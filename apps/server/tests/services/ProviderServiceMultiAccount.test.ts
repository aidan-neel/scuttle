import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { Database } from "bun:sqlite";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { handleProviderRoute } from "../../src/providerRoutes.ts";
import { runCliProbe } from "../../src/providers/adapterSupport.ts";
import { probeClaude } from "../../src/providers/claudeAdapter.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { writeFakeScript } from "../support/fakeProvider.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const makeLayer = (dataDir: string) => {
  const configLayer = ServerConfig.layer({ dbPath: ":memory:", dataDir });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const eventBusLayer = EventBus.layer;
  const providerLayer = ProviderService.layer.pipe(
    Layer.provide(configLayer),
    Layer.provide(sqliteLayer),
    Layer.provide(eventBusLayer),
  );
  return Layer.mergeAll(configLayer, sqliteLayer, eventBusLayer, providerLayer);
};

describe("ProviderService multi-account Shadow Homes", () => {
  it("supports multi-account CRUD, slug IDs, default shadowHomePath, and built-in deletion guard", async () => {
    const dataDir = temp.make("scuttle-multi-acct-");
    const layer = makeLayer(dataDir);

    await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        const initial = yield* providers.listSnapshots();
        expect(initial.every((p) => p.isBuiltIn === true)).toBe(true);

        const claudeWork = yield* providers.createInstance({
          kind: "claude",
          name: "Work",
          env: { ANTHROPIC_API_KEY: "sk-ant-work" },
        });
        expect(claudeWork.id).toBe(ProviderId.make("claude-work"));
        expect(claudeWork.isBuiltIn).toBe(false);
        expect(claudeWork.shadowHomePath).toBe(
          NodePath.join(dataDir, "providers", "claude", "claude-work", "shadow"),
        );
        expect(claudeWork.env).toEqual({ ANTHROPIC_API_KEY: "sk-ant-work" });

        const claudeWorkDup = yield* providers.createInstance({
          kind: "claude",
          name: "Work",
        });
        expect(claudeWorkDup.id).toBe(ProviderId.make("claude-work-2"));

        const codexAidan = yield* providers.createInstance({
          kind: "codex",
          name: "Aidan",
          homePath: "~/codex-shared",
        });
        expect(codexAidan.id).toBe(ProviderId.make("codex-aidan"));
        expect(codexAidan.homePath).toBe("~/codex-shared");
        expect(codexAidan.shadowHomePath).toBe(
          NodePath.join(dataDir, "providers", "codex", "codex-aidan", "shadow"),
        );

        const patched = yield* providers.updateConfig(claudeWork.id, {
          name: "Work Primary",
          env: { CUSTOM_ENV: "yes" },
        });
        expect(patched.name).toBe("Work Primary");
        expect(patched.env).toEqual({ CUSTOM_ENV: "yes" });

        const builtInErr = yield* Effect.flip(providers.deleteInstance(ProviderId.make("claude")));
        expect(builtInErr.message).toContain("cannot be deleted");

        yield* providers.deleteInstance(claudeWorkDup.id);
        const after = yield* providers.listSnapshots();
        expect(after.some((p) => p.id === claudeWorkDup.id)).toBe(false);
        expect(after.some((p) => p.id === claudeWork.id)).toBe(true);
        expect(after.some((p) => p.id === codexAidan.id)).toBe(true);
      }).pipe(Effect.provide(layer)),
    );
  });

  it("self-migrates legacy provider_configs tables missing multi-account columns", async () => {
    const dir = temp.make("scuttle-legacy-db-");
    const dbPath = NodePath.join(dir, "legacy.sqlite");
    const rawDb = new Database(dbPath);
    rawDb.run(`
      CREATE TABLE provider_configs (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        binary_path TEXT NOT NULL DEFAULT '',
        launch_args TEXT NOT NULL DEFAULT '',
        default_model TEXT,
        default_effort TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    rawDb.close();

    const configLayer = ServerConfig.layer({ dbPath, dataDir: dir });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
    const providerLayer = ProviderService.layer.pipe(
      Layer.provide(configLayer),
      Layer.provide(sqliteLayer),
      Layer.provide(EventBus.layer),
    );

    const created = await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        return yield* providers.createInstance({
          kind: "opencode",
          name: "Personal",
        });
      }).pipe(Effect.provide(Layer.mergeAll(configLayer, sqliteLayer, providerLayer))),
    );
    expect(created.id).toBe(ProviderId.make("opencode-personal"));
    expect(created.shadowHomePath).toBe(
      NodePath.join(dir, "providers", "opencode", "opencode-personal", "shadow"),
    );
  });

  it("checks Claude auth hints against resolved CLAUDE_CONFIG_DIR", async () => {
    const root = temp.make("scuttle-claude-probe-");
    const fakeBin = writeFakeScript(
      root,
      "fake-claude",
      `if (process.argv.includes("--version")) { console.log("claude 2.1.0"); process.exit(0); }`,
    );
    const isolatedDir = NodePath.join(root, "isolated-claude");
    NodeFS.mkdirSync(isolatedDir, { recursive: true });
    const cli = { version: runCliProbe, initialize: async () => "" };

    const unauthSnap = await Effect.runPromise(
      probeClaude(
        {
          id: ProviderId.make("claude-iso"),
          kind: "claude",
          name: "Claude Iso",
          enabled: true,
          binaryPath: fakeBin,
          launchArgs: "",
          shadowHomePath: isolatedDir,
        },
        { dataDir: root },
        cli,
      ),
    );
    expect(unauthSnap.version).toBe("2.1.0");
    if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      expect(unauthSnap.status).toBe("unauthenticated");
    }

    NodeFS.writeFileSync(NodePath.join(isolatedDir, ".credentials.json"), '{"token":"ok"}\n');
    const readySnap = await Effect.runPromise(
      probeClaude(
        {
          id: ProviderId.make("claude-iso"),
          kind: "claude",
          name: "Claude Iso",
          enabled: true,
          binaryPath: fakeBin,
          launchArgs: "",
          shadowHomePath: isolatedDir,
        },
        { dataDir: root },
        cli,
      ),
    );
    expect(readySnap.status).toBe("ready");
  });

  it("handles /api/providers/* routes via handleProviderRoute", async () => {
    const dataDir = temp.make("scuttle-routes-");
    const layer = makeLayer(dataDir);

    await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        const call = (method: string, path: string, body?: unknown) =>
          handleProviderRoute(
            new Request(`http://localhost${path}`, {
              method,
              ...(body !== undefined
                ? {
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body),
                  }
                : {}),
            }),
            new URL(`http://localhost${path}`),
            providers,
            method,
          );

        const listRes = yield* call("GET", "/api/providers");
        expect(listRes?.status).toBe(200);

        const createRes = yield* call("POST", "/api/providers", {
          kind: "claude",
          name: "Route Test",
        });
        expect(createRes?.status).toBe(201);
        const created = (yield* Effect.promise(() => createRes!.json())) as { id: string };
        expect(created.id).toBe("claude-route-test");

        const patchRes = yield* call("PATCH", `/api/providers/${created.id}`, {
          name: "Route Renamed",
        });
        expect(patchRes?.status).toBe(200);

        const deleteBuiltInRes = yield* call("DELETE", "/api/providers/claude");
        expect(deleteBuiltInRes?.status).toBe(400);

        const deleteRes = yield* call("DELETE", `/api/providers/${created.id}`);
        expect(deleteRes?.status).toBe(204);

        const unmatched = yield* call("GET", "/api/other");
        expect(unmatched).toBeNull();
      }).pipe(Effect.provide(layer)),
    );
  });
});
