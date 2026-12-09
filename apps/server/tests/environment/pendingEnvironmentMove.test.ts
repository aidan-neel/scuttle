import { afterEach, describe, expect, it, spyOn } from "bun:test";
import type {
  Project,
  QueueEnvironmentMoveResult,
  ServerPushEvent,
  Thread,
  ThreadDetail,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import {
  type CloudHandler,
  call,
  json,
  makeFakeCloud,
  runCloudApp,
  signIn,
  standardHandler,
} from "../cloud/cloudHarness.ts";
import { type AppServices, awaitTurn, SONNET_4_5 } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const dirs = useTempDirs();

const WORKSTATION = {
  id: "env-ws",
  name: "workstation",
  hostname: "ws.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "1.0.0",
  status: "online",
  localServer: "up",
  lastSeenAt: "2026-12-07T00:00:00Z",
  createdAt: "2026-12-01T00:00:00Z",
};

const withEnvironments: CloudHandler = (entry) =>
  new URL(entry.url).pathname === "/v1/environments"
    ? json({ environments: [WORKSTATION] })
    : standardHandler(entry);

const runLinked = (
  body: (events: ServerPushEvent[]) => Effect.Effect<void, unknown, AppServices>,
): Promise<void> =>
  runCloudApp(
    { dataDir: dirs.make("scuttle-pending-env-"), fake: makeFakeCloud(withEnvironments) },
    (events) =>
      Effect.gen(function* () {
        yield* signIn;
        yield* body(events);
      }),
  );

const PROMPT = "Wire the parser into the build";

/** Holds each turn open until `release` runs, so moves can be picked mid-turn. */
const holdTurns = () => {
  const gate = Promise.withResolvers<void>();
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      input.emit({ kind: "session", providerSessionId: "claude-sess-1" });
      await Promise.race([
        gate.promise,
        new Promise((resolve) => input.signal?.addEventListener("abort", resolve)),
      ]);
      return { finalText: "Wired the parser.", providerSessionId: "claude-sess-1" };
    },
  );

  return { release: () => gate.resolve() };
};

afterEach(() => {
  (claudeAdapter.runTurn as { mockRestore?: () => void }).mockRestore?.();
});

const startRunningThread = (path: string) =>
  Effect.gen(function* () {
    const project = (yield* call("POST", "/api/projects", { path })).body as Project;
    const created = yield* call("POST", "/api/threads", {
      projectId: project.id,
      prompt: PROMPT,
      runtime: "local",
      branch: "main",
      modelSelection: SONNET_4_5,
    });

    return (created.body as ThreadDetail).thread;
  });

const pickEnvironment = (threadId: string, targetEnvironmentId: string | null) =>
  Effect.map(
    call("POST", `/api/threads/${threadId}/environment-move`, { targetEnvironmentId }),
    (response) => ({
      status: response.status,
      result: response.body as QueueEnvironmentMoveResult,
    }),
  );

const readDetail = (threadId: string) =>
  Effect.map(call("GET", `/api/threads/${threadId}`), (response) => response.body as ThreadDetail);

const awaitThread = (events: ReadonlyArray<ServerPushEvent>, match: (thread: Thread) => boolean) =>
  Effect.promise(() =>
    waitUntil(() =>
      events.some((event) => event.kind === "thread.upserted" && match(event.thread)),
    ),
  );

describe("picking a machine while a turn runs", () => {
  it("queues the move and applies it once the turn completes", async () => {
    const turns = holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);

        const queued = yield* pickEnvironment(thread.id, "env-ws");
        expect(queued.status).toBe(200);
        expect(queued.result.kind).toBe("queued");
        expect(queued.result.thread.environment).toBeUndefined();
        expect(queued.result.thread.pendingEnvironmentMove?.to).toMatchObject({
          id: "env-ws",
          name: "workstation",
        });
        expect((yield* readDetail(thread.id)).environmentHandoffs).toEqual([]);

        turns.release();
        yield* awaitTurn(events, { userMessage: PROMPT });
        yield* awaitThread(events, (next) => next.environment?.id === "env-ws");

        const detail = yield* readDetail(thread.id);
        expect(detail.thread.environment).toMatchObject({ id: "env-ws", name: "workstation" });
        expect(detail.thread.pendingEnvironmentMove).toBeUndefined();
        expect(detail.environmentHandoffs).toHaveLength(1);
      }),
    );
  });

  it("applies the move before a follow-up queued behind the same turn", async () => {
    const turns = holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* pickEnvironment(thread.id, "env-ws");
        const followUp = yield* call("POST", `/api/threads/${thread.id}/turns`, {
          prompt: "Now add tests",
          mode: "queue",
        });
        expect(followUp.body).toMatchObject({ kind: "queued" });

        turns.release();
        yield* awaitThread(events, (next) => next.environment?.id === "env-ws");
        yield* Effect.sleep("200 millis");

        const detail = yield* readDetail(thread.id);
        expect(detail.turns.map((turn) => turn.userMessage)).toEqual([PROMPT]);
        expect((detail.queuedTurns ?? []).map((queued) => queued.prompt)).toEqual([
          "Now add tests",
        ]);
        expect(detail.environmentHandoffs).toHaveLength(1);
      }),
    );
  });

  it("applies the move when the turn is interrupted", async () => {
    holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* pickEnvironment(thread.id, "env-ws");

        yield* call("POST", `/api/threads/${thread.id}/interrupt`);
        yield* awaitThread(events, (next) => next.environment?.id === "env-ws");

        expect((yield* readDetail(thread.id)).thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });

  it("cancels the queued move when the current machine is picked again", async () => {
    const turns = holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* pickEnvironment(thread.id, "env-ws");

        const cancelled = yield* pickEnvironment(thread.id, null);
        expect(cancelled.result.kind).toBe("cancelled");
        expect(cancelled.result.thread.pendingEnvironmentMove).toBeUndefined();

        turns.release();
        yield* awaitTurn(events, { userMessage: PROMPT });

        const detail = yield* readDetail(thread.id);
        expect(detail.thread.environment).toBeUndefined();
        expect(detail.environmentHandoffs).toEqual([]);
      }),
    );
  });

  it("moves at once when no turn is running", async () => {
    const turns = holdTurns();
    turns.release();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked((events) =>
      Effect.gen(function* () {
        const thread = yield* startRunningThread(path);
        yield* awaitTurn(events, { userMessage: PROMPT });

        const moved = yield* pickEnvironment(thread.id, "env-ws");
        expect(moved.status).toBe(200);
        expect(moved.result.kind).toBe("moved");
        expect(moved.result.thread.environment).toMatchObject({
          id: "env-ws",
          name: "workstation",
        });
        expect(moved.result.thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });

  it("refuses an unknown thread and a machine the account hasn't linked", async () => {
    holdTurns();
    const path = dirs.make("scuttle-pending-env-repo-");
    await runLinked(() =>
      Effect.gen(function* () {
        const missing = yield* pickEnvironment("nope", "env-ws");
        expect(missing.status).toBe(404);

        const thread = yield* startRunningThread(path);
        const unlinked = yield* pickEnvironment(thread.id, "env-missing");
        expect(unlinked.status).toBe(400);
        expect((yield* readDetail(thread.id)).thread.pendingEnvironmentMove).toBeUndefined();
      }),
    );
  });
});
