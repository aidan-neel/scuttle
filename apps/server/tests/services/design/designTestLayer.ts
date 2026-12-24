import { afterEach } from "bun:test";
import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type * as C from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../../src/config.ts";
import { dispatchDesignMcpTool } from "../../../src/mcp/designMcpTools.ts";
import type { McpSessionContext } from "../../../src/mcp/McpSessionRegistry.ts";
import * as Sqlite from "../../../src/persistence/Sqlite.ts";
import * as DesignCanvasService from "../../../src/services/DesignCanvasService.ts";
import * as EventBus from "../../../src/services/EventBus.ts";
import { removeDir } from "../../support/removeDir.ts";

export const run = Effect.runPromise;
const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-design-test-"));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => {
  while (tempDirs.length > 0) removeDir(tempDirs.pop()!);
});

export type DesignSvc = DesignCanvasService.DesignCanvasService["Service"];

export const call = <T>(
  svc: DesignSvc,
  ctx: McpSessionContext,
  tool: string,
  args: Record<string, unknown> = {},
) => dispatchDesignMcpTool(tool, args, ctx, svc) as Promise<T>;

export const withTestLayer = async (
  fn: (
    svc: DesignSvc,
    bus: EventBus.EventBus["Service"],
    db: Database,
    events: C.ServerPushEvent[],
  ) => Promise<void>,
) => {
  const cfg = ServerConfig.layer({ dbPath: ":memory:", dataDir: makeTempDir() });
  const sql = Sqlite.layer.pipe(Layer.provide(cfg));
  const busLayer = EventBus.layer;
  const design = DesignCanvasService.layer().pipe(
    Layer.provide(cfg),
    Layer.provide(sql),
    Layer.provide(busLayer),
  );
  const events: C.ServerPushEvent[] = [];
  await run(
    Effect.scoped(
      Effect.gen(function* () {
        const [bus, { db }, svc] = yield* Effect.all([
          EventBus.EventBus,
          Sqlite.SqliteDatabase,
          DesignCanvasService.DesignCanvasService,
        ]);
        const off = bus.subscribe((e) => events.push(e));
        try {
          yield* Effect.promise(() => fn(svc, bus, db, events));
        } finally {
          off();
        }
      }).pipe(Effect.provide(Layer.mergeAll(cfg, sql, busLayer, design))),
    ),
  );
};

export const makeCtx = (
  threadId: string,
  projectId: string,
  providerId?: string,
): McpSessionContext => ({
  threadId,
  projectId,
  ...(providerId ? { providerId } : {}),
  createdAt: Date.now(),
  lastSeenAt: Date.now(),
});

export const seedThread = (db: Database, id: string, projectId: string) => {
  const now = new Date().toISOString();
  db.query(
    "INSERT OR IGNORE INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run(projectId, projectId, `/tmp/${projectId}`, now, now);
  db.query(
    "INSERT OR IGNORE INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at) VALUES (?, ?, ?, 'Design', 'local', 'main', '/tmp', 'claude', 'claude', 'sonnet', '{\"kind\":\"idle\"}', ?, ?)",
  ).run(id, projectId, projectId, now, now);
};
