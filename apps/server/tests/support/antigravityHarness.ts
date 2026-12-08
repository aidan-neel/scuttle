import { spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ModelSelection, type ProviderKind, type ThreadTurn } from "@scuttle/contracts";
import { ProviderId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { readGitForgeOptions } from "../../src/services/GitForgeService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as PrWatchService from "../../src/services/PrWatchService.ts";
import * as ScheduledTaskService from "../../src/services/ScheduledTaskService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { listDelegationsByParentThread } from "../../src/services/agent/agentWorkStore.ts";

export const TOS = "Antigravity Terms of Service";

const select = (providerId: string, providerKind: ProviderKind, model: string) =>
  Schema.decodeUnknownSync(ModelSelection)({
    providerId: ProviderId.make(providerId),
    providerKind,
    model,
  });

export const MODELS = {
  claude: select("claude", "claude", "claude-opus-5-5"),
  codex: select("codex", "codex", "gpt-6.2-sol"),
  opencode: select("opencode", "opencode", "opencode-model"),
  copilot: select("copilot", "copilot", "copilot-model"),
  acp: select("acp-devin", "acp-registry", "devin-model"),
  acpWrappedAgy: select("acp-agy", "acp-registry", "gemini-4-carbon"),
  businessAgy: select("antigravity-business", "antigravity", "gemini-4-carbon"),
  vertexAgy: select("antigravity-vertex", "antigravity", "gemini-4-carbon"),
  consumerAgy: select("antigravity", "antigravity", "gemini-4-carbon"),
  apiAgy: select("antigravity-api", "antigravity", "gemini-4-carbon"),
};

export const makeAntigravityHarness = async (
  forgeReply: (argv: ReadonlyArray<string>) => string = () => "[]",
) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-agy-"));
  const ran: ProviderKind[] = [];
  const spies = (["claude", "codex", "antigravity"] as const).map((kind) =>
    spyOn(getHarnessAdapter(kind), "runTurn").mockImplementation(async () => {
      ran.push(kind);
      return { finalText: "Done." };
    }),
  );
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      { dbPath: ":memory:", dataDir: root, seedCwdProject: false },
      {
        ...readGitForgeOptions({}),
        runner: (argv) =>
          Effect.sync(() => ({
            exitCode: 0,
            stdout: forgeReply(argv),
            stderr: "",
            timedOut: false,
          })),
      },
      { wakeupDebounceMs: 60_000, enableCheckInScheduler: false },
    ),
  );
  const run = runtime.runPromise;
  const services = await run(
    Effect.gen(function* () {
      const { db } = yield* Sqlite.SqliteDatabase;
      db.exec(
        "UPDATE provider_configs SET enabled = 1 WHERE id IN ('claude', 'codex', 'antigravity')",
      );
      db.exec(
        "INSERT INTO provider_configs (id, kind, name, enabled, binary_path, launch_args, auth_method, created_at, updated_at) VALUES ('antigravity-api', 'antigravity', 'Antigravity API', 1, 'agy', '', 'gemini-api-key', '2026-11-29', '2026-11-29')",
      );
      db.exec(
        `INSERT INTO provider_configs (id, kind, name, enabled, binary_path, launch_args, auth_method, acp_registry_json, created_at, updated_at) VALUES
         ('antigravity-business', 'antigravity', 'Antigravity Business', 1, 'agy', '', 'oauth-business', NULL, '2026-11-29', '2026-11-29'),
         ('antigravity-vertex', 'antigravity', 'Antigravity Vertex', 1, 'agy', '', 'agent-platform', NULL, '2026-11-29', '2026-11-29'),
         ('acp-devin', 'acp-registry', 'Devin', 1, 'devin', '', NULL, '{"acpAgentId":"devin"}', '2026-11-29', '2026-11-29'),
         ('acp-agy', 'acp-registry', 'Wrapped', 1, 'npx', '', NULL, '{"acpAgentId":"google-antigravity"}', '2026-11-29', '2026-11-29')`,
      );
      db.exec("UPDATE provider_configs SET enabled = 1 WHERE id IN ('opencode', 'copilot')");
      const projects = yield* ProjectService.ProjectService;
      const project = yield* projects.create({ path: root, name: "agy" });
      return {
        db,
        project,
        agents: yield* AgentService.AgentService,
        threads: yield* ThreadService.ThreadService,
        schedules: yield* ScheduledTaskService.ScheduledTaskService,
        prWatch: yield* PrWatchService.PrWatchService,
        mcp: yield* buildScuttleMcpDeps,
      };
    }),
  );
  const { agents, threads, project, mcp, db } = services;

  const thread = (modelSelection: ModelSelection) =>
    run(
      threads.createIdle({
        projectId: project.id,
        title: "Thread",
        runtime: "local",
        branch: "main",
        modelSelection,
      }),
    );
  const delegate = (parentThreadId: ThreadId, modelSelection?: ModelSelection) =>
    run(
      agents.delegateFromThread(parentThreadId, {
        title: "Worker",
        brief: "Do it",
        runtime: "local",
        ...(modelSelection ? { modelSelection } : {}),
      }),
    );
  const ctxOf = (threadId: string, extra: { readonly agentId?: string } = {}) => ({
    threadId,
    projectId: project.id,
    createdAt: 0,
    lastSeenAt: 0,
    ...extra,
  });
  const callTool = async (threadId: string, name: string, args: Record<string, unknown>) => {
    const outcome = await mcp.dispatchExtension(name, args, ctxOf(threadId));
    return outcome.handled ? outcome.result : undefined;
  };
  const switchThread = (threadId: ThreadId, modelSelection: ModelSelection) =>
    db
      .query("UPDATE threads SET provider_id = ?, provider_kind = ?, model = ? WHERE id = ?")
      .run(modelSelection.providerId, modelSelection.providerKind, modelSelection.model, threadId);
  const turns = async (threadId: ThreadId): Promise<ReadonlyArray<ThreadTurn>> =>
    (await run(threads.getDetail(threadId))).turns;
  const settled = async (threadId: ThreadId) => {
    for (let end = Date.now() + 4_000; Date.now() < end; await Bun.sleep(10)) {
      const detail = await run(threads.getDetail(threadId));
      const turnsDone =
        detail.turns.length > 0 && detail.turns.every((t) => t.status !== "running");
      if (turnsDone && detail.thread.status.kind !== "running") return;
    }
    throw new Error("Timed out waiting for the thread to settle.");
  };

  return {
    ...services,
    run,
    ran,
    thread,
    delegate,
    ctxOf,
    callTool,
    switchThread,
    turns,
    settled,
    delegationsOf: (threadId: ThreadId) => listDelegationsByParentThread(db, threadId),
    dispose: async () => {
      for (const spy of spies) spy.mockRestore();
      await runtime.dispose();
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
};
