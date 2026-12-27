import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AgentId, ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import type { ServerLimits } from "../../src/serverLimits.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { apiRequest } from "./appRun.ts";
import { removeDir } from "./removeDir.ts";

export const CLAUDE = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-5-5",
};

export const makeQueueHarness = async (limits: Partial<ServerLimits> = {}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-queue-"));
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      {
        dbPath: ":memory:",
        dataDir: root,
        seedCwdProject: false,
        limits: { maxActiveWorkers: null, maxTurnMs: null, ...limits },
      },
      undefined,
      { enableCheckInScheduler: false },
    ),
  );
  const run = runtime.runPromise;
  const services = await run(
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const { db } = yield* Sqlite.SqliteDatabase;
      db.exec("UPDATE provider_configs SET enabled = 1 WHERE id = 'claude'");
      const project = yield* projects.create({ path: root, name: "queue" });
      const threads = yield* ThreadService.ThreadService;
      const thread = yield* threads.createIdle({
        projectId: project.id,
        title: "Queue",
        runtime: "local",
        branch: "main",
        modelSelection: CLAUDE,
      });
      return {
        db,
        threads,
        thread,
        eventBus: yield* EventBus.EventBus,
        providers: yield* ProviderService.ProviderService,
      };
    }),
  );
  const { db, thread } = services;
  return {
    ...services,
    run,
    setProviderEnabled: (enabled: boolean) =>
      db.query("UPDATE provider_configs SET enabled = ? WHERE id = 'claude'").run(enabled ? 1 : 0),
    queued: () => listQueuedTurnsByThread(db, thread.id).map(({ id, prompt }) => ({ id, prompt })),
    status: () => readThreadById(db, thread.id)?.status,
    turns: async () => (await run(services.threads.getDetail(thread.id))).turns,
    post: (path: string) => run(apiRequest("POST", path)),
    dispose: async () => {
      await runtime.dispose();
      removeDir(root);
    },
  };
};

export type QueueHarness = Awaited<ReturnType<typeof makeQueueHarness>>;

const NOW = "2026-12-09T00:00:00.000Z";

export const runUntilStopped = (input: HarnessTurnInput) =>
  new Promise<HarnessTurnResult>((resolve) => {
    input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
  });

export const makeBotThread = (env: QueueHarness) =>
  insertAgent(env.db, {
    id: AgentId.make("agent-1"),
    kind: "lead",
    projectId: env.thread.projectId,
    projectName: "queue",
    projectPath: env.thread.cwd,
    name: "Bot",
    purpose: "",
    primaryThreadId: env.thread.id,
    runtime: "local",
    modelSelection: CLAUDE,
    modelStack: {},
    instructionsMd: "",
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
