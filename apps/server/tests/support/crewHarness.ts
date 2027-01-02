import { ResourceWatcherService } from "../../src/services/ResourceWatcherService.ts";
import { WorktreeService } from "../../src/services/WorktreeService.ts";
import { spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  isActiveDelegationStatus,
  type ModelTierConfig,
  type ProviderKind,
} from "@scuttle/contracts";
import { AgentIssueId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { buildScuttleMcpDeps } from "../../src/mcp/wireMcpDeps.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import type { HarnessEvent, HarnessTurnInput } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import type { ServerLimits } from "../../src/serverLimits.ts";
import {
  CAPTAIN_WAKEUP_PROMPT,
  DELEGATION_WAKEUP_PROMPT,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { readIssueById } from "../../src/services/agent/agentIssueStore.ts";
import { listDelegationsByParentThread } from "../../src/services/agent/agentWorkStore.ts";
import type { ChecksWait } from "../../src/services/agent/checksHold.ts";
import type { CompletionProbe } from "../../src/services/agent/completionCheck.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import {
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { makeTempGitRepo } from "./gitRepo.ts";
import { removeDir } from "./removeDir.ts";

const MOCKED: ReadonlyArray<ProviderKind> = ["claude", "codex", "antigravity"];

export const until = async (fn: () => boolean | Promise<boolean>, ms = 5_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(5)) if (await fn()) return;
  throw new Error("Timed out waiting for condition.");
};

/** A captain with its own project. Each worker turn runs until `finish` or `fail` settles its brief. */
export const makeCrewHarness = async (
  limits: Partial<ServerLimits> = {},
  options: {
    readonly completionProbe?: CompletionProbe;
    readonly checksWait?: ChecksWait;
    /** How long a worker takes to exit once its run is stopped, like a provider process does. */
    readonly stopDelayMs?: number;
    /** The wakeup debounce; while other workers run, a partial wakeup waits 12 of these. */
    readonly wakeupDebounceMs?: number;
    /** A plain folder spares each turn its Git snapshots, which are slow on Windows. */
    readonly projectKind?: "git-repo" | "plain-folder";
  } = {},
) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-crew-")),
  );
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
  const prompts: string[] = [];
  const inputs: HarnessTurnInput[] = [];
  const emitters = new Map<string, HarnessTurnInput["emit"]>();
  let captainTurn: Promise<void> = Promise.resolve();
  let disposing = false;
  const gate = (key: string) => {
    const existing = gates.get(key) ?? Promise.withResolvers<string>();
    gates.set(key, existing);
    return existing;
  };
  const runTurn = async (input: HarnessTurnInput) => {
    prompts.push(input.prompt);
    inputs.push(input);
    const task = /^Task \(\w+\): (.+)$/m.exec(input.prompt)?.[1];
    if (task === undefined && !disposing) await captainTurn;
    if (task === undefined || disposing) return { finalText: "Ok." };
    const aborted = new Promise<{ interrupted: true }>((resolve) => {
      const stop = () => resolve({ interrupted: true });
      const delay = options.stopDelayMs;
      input.signal.addEventListener("abort", () => (delay ? setTimeout(stop, delay) : stop()), {
        once: true,
      });
    });
    const key = /\((?:panel|council) \d+\/\d+: (.+)\)$/.exec(task)?.[1] ?? task;
    emitters.set(key, input.emit);
    return await Promise.race([gate(key).promise.then((finalText) => ({ finalText })), aborted]);
  };
  const spies = MOCKED.map((kind) =>
    spyOn(getHarnessAdapter(kind), "runTurn").mockImplementation(runTurn),
  );
  const runtime = ManagedRuntime.make(
    makeAppLayer(
      {
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
        limits: { maxActiveWorkers: null, maxTurnMs: null, ...limits },
      },
      undefined,
      {
        wakeupDebounceMs: options.wakeupDebounceMs ?? 15,
        enableCheckInScheduler: false,
        ...(options.completionProbe ? { completionProbe: options.completionProbe } : {}),
        ...(options.checksWait ? { checksWait: options.checksWait } : {}),
      },
    ),
  );
  const run = runtime.runPromise;
  const watcher = await run(Effect.service(ResourceWatcherService));
  const { agents, threads, worktrees, db, eventBus, mcp, agent, project } = await run(
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const agentService = yield* AgentService.AgentService;
      const { db } = yield* Sqlite.SqliteDatabase;
      db.exec(
        "UPDATE provider_configs SET enabled = 1 WHERE id IN ('claude', 'codex', 'antigravity')",
      );
      const path =
        options.projectKind === "plain-folder"
          ? NodeFS.mkdtempSync(NodePath.join(root, "crew-"))
          : makeTempGitRepo(root, "crew");
      const created = yield* projects.create({ path, name: "crew" });
      return {
        agents: agentService,
        worktrees: yield* WorktreeService,
        threads: yield* ThreadService.ThreadService,
        db,
        eventBus: yield* EventBus.EventBus,
        mcp: yield* buildScuttleMcpDeps,
        agent: (yield* agentService.list()).find((a) => a.projectId === created.id)!,
        project: created,
      };
    }),
  );
  const captain: McpSessionContext = {
    threadId: agent.primaryThreadId,
    projectId: project.id,
    agentId: agent.id,
    createdAt: Date.now(),
    lastSeenAt: Date.now(),
  };
  const isBusy = () =>
    db
      .query(
        `SELECT 1 FROM threads WHERE json_extract(status_json, '$.kind') = 'running'
         UNION ALL SELECT 1 FROM turns WHERE status = 'running' LIMIT 1`,
      )
      .get() !== null;
  const turns = async (threadId: ThreadId = agent.primaryThreadId) =>
    (await run(threads.getDetail(threadId))).turns;

  return {
    watcher,
    prompts,
    inputs,
    /** Keeps every turn that is not a worker's first one running until the returned release. */
    holdTurns: () => {
      const hold = Promise.withResolvers<void>();
      captainTurn = hold.promise;
      return hold.resolve;
    },
    agents,
    worktrees,
    threads,
    db,
    eventBus,
    mcp,
    agent,
    project,
    captain,
    turns,
    run,
    finish: (key: string, report = `${key} report`) => gate(key).resolve(report),
    started: (key: string) => until(() => emitters.has(key)),
    step: (key: string, count = 1) => {
      for (let step = 0; step < count; step += 1)
        emitters.get(key)?.({
          kind: "activity.started",
          key: `${key}-step-${crypto.randomUUID()}`,
          activityKind: "tool",
          label: "Ran a tool",
          activeLabel: "Running a tool",
        });
    },
    emit: (key: string, event: HarnessEvent) => emitters.get(key)?.(event),
    fail: (key: string) => {
      const { promise, reject } = gate(key);
      promise.catch(() => undefined);
      reject(new Error(`${key} crashed`));
    },
    /** Ends the worker's current turn with `error`, so its next turn runs until settled again. */
    failWith: (key: string, error: Error) => {
      const { reject } = gate(key);
      gates.delete(key);
      emitters.delete(key);
      reject(error);
    },
    useStack: (config: ModelTierConfig) => {
      writeModelStackEnabled(db, true);
      writeModelTierScope(db, { kind: "global" }, config);
    },
    /** Several workers may share an issue here, so tests can cover how they settle together. */
    delegate: (title: string, issueId?: string) =>
      run(
        agents.delegateTask(agent.id, {
          role: "small",
          kind: "task",
          title,
          brief: title,
          runtime: "local",
          ...(issueId ? { issueId: AgentIssueId.make(issueId), allowSecondWorker: true } : {}),
        }),
      ),
    createIssue: () => run(agents.createIssue(agent.id, { title: "Shared issue" })),
    issueState: (issueId: string) => readIssueById(db, agent.id, issueId)?.state,
    workers: () => listDelegationsByParentThread(db, agent.primaryThreadId),
    active: () =>
      listDelegationsByParentThread(db, agent.primaryThreadId).filter((d) =>
        isActiveDelegationStatus(d.status),
      ).length,
    wakeups: async (threadId?: ThreadId) =>
      (await turns(threadId)).filter(
        (turn) =>
          turn.userMessage === CAPTAIN_WAKEUP_PROMPT ||
          turn.userMessage === DELEGATION_WAKEUP_PROMPT ||
          turn.userMessage === PARTIAL_WAKEUP_PROMPT,
      ),
    dispose: async () => {
      disposing = true;
      for (const [, { resolve }] of gates) resolve("Disposed.");
      // A turn settles before its checkpoint does, and a wakeup can still follow, so removal
      // waits until every thread has rested for longer than the wakeup debounce.
      let restedSince = Date.now();
      await until(() => {
        if (isBusy()) restedSince = Date.now();
        return Date.now() - restedSince > 60;
      });
      await runtime.dispose();
      for (const spy of spies) spy.mockRestore();
      await until(() => {
        removeDir(root);
        return !NodeFS.existsSync(root);
      });
    },
  };
};

export type CrewHarness = Awaited<ReturnType<typeof makeCrewHarness>>;
