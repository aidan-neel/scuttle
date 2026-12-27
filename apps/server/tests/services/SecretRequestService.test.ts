import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { SecretRequest, ServerPushEvent, ThreadTurn } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import { dispatchSecretMcpTool } from "../../src/mcp/secretMcpTools.ts";
import { handleSecretApiRequest } from "../../src/secretRoutes.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as SecretRequestService from "../../src/services/secrets/SecretRequestService.ts";
import * as Vault from "../../src/services/secrets/SecretVaultService.ts";
import { expectPrivate } from "./secretPermissions.ts";
import { removeDir } from "../support/removeDir.ts";

const SECRET = "sk-live-do-not-leak-0123456789";
const threadId = ThreadId.make("thread-1");
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) removeDir(dir);
});

const makeLayer = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-secrets-"));
  tempDirs.push(root);
  const filesDir = NodePath.join(root, "files");
  const eventBusLayer = EventBus.layer;
  const layer = Layer.mergeAll(
    eventBusLayer,
    SecretRequestService.layer({ filesDir }).pipe(
      Layer.provideMerge(Vault.layer),
      Layer.provide(ServerConfig.layer({ dbPath: ":memory:", dataDir: root })),
      Layer.provide(eventBusLayer),
    ),
  );

  return { filesDir, layer };
};

const run = <A, E>(
  layer: Layer.Layer<
    EventBus.EventBus | SecretRequestService.SecretRequestService | Vault.SecretVaultService
  >,
  body: (ctx: {
    readonly service: SecretRequestService.SecretRequestService["Service"];
    readonly vault: Vault.SecretVaultService["Service"];
    readonly events: ReadonlyArray<ServerPushEvent>;
    readonly bus: EventBus.EventBus["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const bus = yield* EventBus.EventBus;
      const events: ServerPushEvent[] = [];
      bus.subscribe((event) => events.push(event));
      const service = yield* SecretRequestService.SecretRequestService;
      const vault = yield* Vault.SecretVaultService;
      return yield* body({ service, events, bus, vault });
    }).pipe(Effect.provide(layer)),
  );

const open = (
  service: SecretRequestService.SecretRequestService["Service"],
  overrides: Partial<SecretRequestService.OpenSecretRequestInput> = {},
) =>
  service
    .request({
      threadId,
      projectId: "proj-1",
      label: "GitHub token",
      reason: "Configure the GitHub MCP server",
      delivery: "secretRef",
      ...overrides,
    })
    .pipe(Effect.forkChild);

const waitForPending = (service: SecretRequestService.SecretRequestService["Service"]) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 50; attempt++) {
      const [pending] = yield* service.listPending(threadId);
      if (pending) return pending;
      yield* Effect.sleep("5 millis");
    }
    return yield* Effect.die("No pending secret request appeared.");
  });

describe("SecretRequestService", () => {
  it("returns only uncached vault summaries and redacts invalid request bodies", async () => {
    const { layer } = makeLayer();
    const call = (method: string, path = "", body?: unknown) => {
      const url = new URL("http://localhost/api/secrets/vault" + path);
      const request = new Request(url.href, {
        method,
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return handleSecretApiRequest(request, url);
    };
    await Effect.runPromise(
      Effect.gen(function* () {
        const url = new URL("http://localhost/api/secrets/vault");
        const foreign = new Request(url.href, { headers: { origin: "https://untrusted.test" } });
        expect((yield* handleSecretApiRequest(foreign, url))?.status).toBe(403);
        const invalid = yield* call("POST", "", { name: "invalid name", secret: SECRET });
        expect(invalid?.status).toBe(400);
        expect(yield* Effect.promise(() => invalid!.text())).not.toContain(SECRET);

        const saved = yield* call("POST", "", { name: "KEY", secret: SECRET });
        const list = yield* call("GET");
        expect(list?.headers.get("Cache-Control")).toBe("no-store");
        const [entry] = yield* (yield* Vault.SecretVaultService).list();
        expect(yield* Effect.promise(() => saved!.json())).toEqual(entry);
        expect(yield* Effect.promise(() => list!.json())).toEqual([entry]);
        expect(JSON.stringify(entry)).not.toContain(SECRET);
        expect(yield* call("GET", "/" + entry!.id)).toBeNull();
        expect((yield* call("DELETE", "/" + entry!.id))?.status).toBe(204);
        expect(yield* (yield* Vault.SecretVaultService).list()).toEqual([]);
      }).pipe(Effect.provide(layer)),
    );
  });

  it("saves on consent and reuses the vault ID without publishing the value", async () => {
    const { layer } = makeLayer();
    await run(layer, ({ service, vault, events }) =>
      Effect.gen(function* () {
        const first = yield* open(service);
        const pending = yield* waitForPending(service);
        const saved = yield* service.answer(threadId, pending.id, {
          type: "secret",
          secret: SECRET,
          saveToVault: { name: "github_token" },
        });
        const initial = yield* Fiber.join(first);
        const [summary] = yield* vault.list();
        if (!summary) throw new Error("Expected a saved secret");
        expect(summary.name).toBe("GITHUB_TOKEN");

        const second = yield* open(service);
        const next = yield* waitForPending(service);
        const reused = yield* service.answer(threadId, next.id, {
          type: "vault",
          vaultSecretId: summary.id,
        });
        const outcome = yield* Fiber.join(second);
        expect(JSON.stringify([events, saved, initial, summary, reused, outcome])).not.toContain(
          SECRET,
        );
        if (outcome.status !== "saved" || outcome.delivery !== "secretRef") throw new Error();
        expect(yield* service.consume({ ref: outcome.secretRef, projectId: "proj-1" })).toBe(
          SECRET,
        );
        expect((yield* vault.list())[0]?.lastUsedAt).toBeTruthy();
      }),
    );
  });

  it("returns a one-use secretRef and never publishes or returns the value", async () => {
    const { layer } = makeLayer();
    await run(layer, ({ service, events }) =>
      Effect.gen(function* () {
        const fiber = yield* open(service);
        const pending = yield* waitForPending(service);
        expect(pending.status).toBe("pending");

        const answered = yield* service.answer(threadId, pending.id, {
          type: "secret",
          secret: SECRET,
        });
        const outcome = yield* Fiber.join(fiber);

        expect(answered.status).toBe("saved");
        expect(outcome.status).toBe("saved");
        expect(JSON.stringify([answered, outcome, events])).not.toContain(SECRET);
        expect(yield* service.listPending(threadId)).toEqual([]);
        if (outcome.status !== "saved" || outcome.delivery !== "secretRef") throw new Error();
        expect(outcome.secretRef).toMatch(/^secret-ref:[0-9a-f]{32}$/);

        const wrongProject = yield* Effect.flip(
          service.consume({ ref: outcome.secretRef, projectId: "other" }),
        );
        expect(wrongProject.reason).toBe("ref-unavailable");
        expect(yield* service.consume({ ref: outcome.secretRef, projectId: "proj-1" })).toBe(
          SECRET,
        );
        const reused = yield* Effect.flip(
          service.consume({ ref: outcome.secretRef, projectId: "proj-1" }),
        );
        expect(reused.reason).toBe("ref-unavailable");
      }),
    );
  });

  it("writes file delivery to an owner-only file and removes it on shutdown", async () => {
    const { layer, filesDir } = makeLayer();
    const file = await run(layer, ({ service }) =>
      Effect.gen(function* () {
        const fiber = yield* open(service, { delivery: "file" });
        const pending = yield* waitForPending(service);
        yield* service.answer(threadId, pending.id, { type: "secret", secret: SECRET });
        const outcome = yield* Fiber.join(fiber);

        expect(JSON.stringify(outcome)).not.toContain(SECRET);
        if (outcome.status !== "saved" || outcome.delivery !== "file") throw new Error();
        expect(NodePath.dirname(outcome.file)).toBe(filesDir);
        expectPrivate(outcome.file);
        expectPrivate(filesDir);
        expect(NodeFS.readFileSync(outcome.file, "utf8")).toBe(SECRET);
        return outcome.file;
      }),
    );

    expect(NodeFS.existsSync(file)).toBe(false);
  });

  it("reports declined requests and rejects a second answer", async () => {
    const { layer } = makeLayer();
    await run(layer, ({ service }) =>
      Effect.gen(function* () {
        const fiber = yield* open(service);
        const pending = yield* waitForPending(service);
        yield* service.answer(threadId, pending.id, { type: "decline" });
        expect(yield* Fiber.join(fiber)).toEqual({ status: "declined" });

        const late = yield* Effect.flip(
          service.answer(threadId, pending.id, { type: "secret", secret: SECRET }),
        );
        expect(late).toMatchObject({ reason: "not-found" });
      }),
    );
  });

  it("expires a request after its timeout and when its turn stops", async () => {
    const { layer } = makeLayer();
    await run(layer, ({ service, events, bus }) =>
      Effect.gen(function* () {
        const timed = yield* open(service, { timeoutMs: 1_000 });
        expect(yield* Fiber.join(timed)).toEqual({ status: "expired" });

        const turnBound = yield* open(service, { turnId: "turn-9" });
        yield* waitForPending(service);
        const stopped = { id: "turn-9", threadId, status: "interrupted" } as unknown as ThreadTurn;
        bus.publishSync({ kind: "turn.upserted", turn: stopped });
        expect(yield* Fiber.join(turnBound)).toEqual({ status: "expired" });

        const statuses = events.flatMap((event) =>
          event.kind === "secret.request.updated" ? [(event.request as SecretRequest).status] : [],
        );
        expect(statuses).toEqual(["pending", "expired", "pending", "expired"]);
        expect(yield* service.listPending(threadId)).toEqual([]);
      }),
    );
  });

  it("rejects malformed refs and answers from another thread", async () => {
    const { layer } = makeLayer();
    await run(layer, ({ service }) =>
      Effect.gen(function* () {
        const bad = yield* Effect.flip(service.consume({ ref: "plain", projectId: "proj-1" }));
        expect(bad.reason).toBe("invalid-ref");

        const fiber = yield* open(service);
        const pending = yield* waitForPending(service);
        const foreign = yield* Effect.flip(
          service.answer(ThreadId.make("thread-2"), pending.id, { type: "decline" }),
        );
        expect(foreign).toMatchObject({ reason: "not-found" });
        yield* service.answer(threadId, pending.id, { type: "decline" });
        yield* Fiber.join(fiber);
      }),
    );
  });

  it("scuttle_request_secret returns only the reference and rejects non-http setup links", async () => {
    const { layer } = makeLayer();
    await run(layer, ({ service }) =>
      Effect.gen(function* () {
        const session = { threadId, projectId: "proj-1", createdAt: 0, lastSeenAt: 0 };
        const deps = { secrets: service, runningTurnId: () => "turn-1" };
        const call = (args: Record<string, unknown>) =>
          Effect.promise(() =>
            dispatchSecretMcpTool("scuttle_request_secret", args, session, deps),
          );

        const rejected = yield* Effect.promise(() =>
          dispatchSecretMcpTool(
            "scuttle_request_secret",
            { label: "Token", reason: "Setup", url: "javascript:alert(1)" },
            session,
            deps,
          ).then(
            () => null,
            (error: unknown) => error,
          ),
        );
        expect(rejected).toBeInstanceOf(Error);

        const fiber = yield* call({
          label: "Token",
          reason: "Setup",
          url: "https://github.com/settings/tokens",
          suggestedKey: "GITHUB_TOKEN",
        }).pipe(Effect.forkChild);
        const pending = yield* waitForPending(service);
        expect(pending.url).toBe("https://github.com/settings/tokens");
        expect(pending.suggestedKey).toBe("GITHUB_TOKEN");
        yield* service.answer(threadId, pending.id, { type: "secret", secret: SECRET });
        const result = yield* Fiber.join(fiber);

        expect(JSON.stringify(result)).not.toContain(SECRET);
        expect(result).toMatchObject({ status: "saved", delivery: "secretRef" });
      }),
    );
  });
});
