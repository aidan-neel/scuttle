import type { Database } from "bun:sqlite";
import type {
  PendingApproval,
  RunBudgetPause,
  RunBudgetStatus,
  Thread,
  ThreadStatus,
  TurnOrigin,
  UserInputAnswers,
} from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import type * as EventBus from "../EventBus.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import { hasQueuedTurns } from "../threadQueueStore.ts";
import { interruptThreadRun } from "../threadRewind.ts";
import type { ActiveRun, PendingApprovalResolver } from "../turnRunner.ts";
import { insertApprovalRow } from "../turnRunnerHelpers.ts";
import { readGovernanceSettings } from "./governanceStore.ts";
import {
  capReached,
  describeCap,
  isReviewWork,
  readOpenPause,
  readReviewRounds,
  readRun,
  readRunStatus,
  readRunUsage,
  type Run,
  runRootOf,
} from "./runBudget.ts";

type ReachedCap = Pick<RunBudgetPause, "cap" | "used" | "limit">;

/** Callers that only see the error's text look for this. */
const PAUSED_PHRASE = "This run is paused";

const STOP_OPTION = "Stop";

export const stopsRun = (answers: UserInputAnswers): boolean =>
  Object.values(answers).flat().includes(STOP_OPTION);

export class RunPausedError extends Error {}

export const isRunPaused = (error: { readonly message: string }): boolean =>
  error.message.includes(PAUSED_PHRASE);

const pausedMessage = (run: Run, reached: ReachedCap): string =>
  `${PAUSED_PHRASE}: it used ${describeCap(reached)}. ${
    run.canAsk
      ? "Scuttle asked the user whether to continue. End your turn now. Nothing else starts until they answer."
      : "Tell your lead where you stopped and end your turn."
  }`;

export interface RunGovernor {
  /** Throws when the run is paused, or when this turn would take it past a cap. */
  readonly admitTurn: (threadId: ThreadId, origin: TurnOrigin) => void;
  readonly admitWorker: (
    parentThreadId: ThreadId,
    work: Parameters<typeof isReviewWork>[0],
  ) => void;
  /** Stops the whole run once its turns have spent the limit. */
  readonly checkSpend: (threadId: ThreadId) => void;
  readonly status: (threadId: ThreadId) => RunBudgetStatus;
  /** The threads of a run the user just continued, once. Their queued messages start again. */
  readonly takeResumed: (threadId: ThreadId) => ReadonlyArray<ThreadId>;
}

export const makeRunGovernor = (deps: {
  readonly db: Database;
  readonly eventBus: Pick<EventBus.EventBus["Service"], "publishSync">;
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly startQueue: (threadId: ThreadId) => void;
}): RunGovernor => {
  const { db, activeRuns } = deps;
  const paused = new Set<string>();

  const askToContinue = (run: Run, pause: RunBudgetPause) => {
    const threadId = run.rootId;
    const active = activeRuns.get(threadId);
    const turnId =
      active?.turnId ??
      db
        .query<{ readonly id: string }, [string]>(
          "SELECT id FROM turns WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
        )
        .get(threadId)?.id;
    if (turnId === undefined) return;

    const question = `This run used ${describeCap(pause)}. Continue?`;
    const options = ["Continue", STOP_OPTION].map((label) => ({ id: label, label }));
    const approval: PendingApproval = {
      id: ApprovalId.make(crypto.randomUUID()),
      threadId,
      turnId: TurnId.make(turnId),
      kind: "question",
      title: "Run paused",
      description: question,
      options,
      questions: [{ id: "continue", question, options, allowCustom: true }],
      status: "pending",
      createdAt: pause.pausedAt,
      budget: pause,
    };
    insertApprovalRow(db, approval, undefined, true);
    deps.eventBus.publishSync({ kind: "approval.updated", approval });
    deps.updateThreadStatus(threadId, {
      kind: "needs-input",
      approvalId: approval.id,
      ...(active ? {} : { turnEnded: true }),
    });
  };

  const park = (run: Run, reached: ReachedCap) => {
    paused.add(run.rootId);
    logRuntimeEvent({ event: "run.paused", threadId: run.rootId, ...reached });
    if (!run.canAsk) return;
    askToContinue(run, {
      kind: "budget_paused",
      ...reached,
      pausedAt: new Date().toISOString(),
      usage: readRunUsage(db, run),
      caps: readGovernanceSettings(db).runCaps,
    });
  };

  const refuse = (run: Run, reached: ReachedCap): never => {
    paused.add(run.rootId);
    throw new RunPausedError(pausedMessage(run, reached));
  };

  /** Refuses more work for a run that is paused or has used up its spend or turns. */
  const requireWithin = (threadId: ThreadId): Run => {
    const run = readRun(db, threadId);
    const pause = readOpenPause(db, run.rootId);
    if (pause) return refuse(run, pause);
    const reached = capReached(readRunUsage(db, run), readGovernanceSettings(db).runCaps);
    if (!reached) return run;
    park(run, reached);
    return refuse(run, reached);
  };

  // A worker's first turn carries the user's origin, but its lead started it.
  const isFromUser = (threadId: ThreadId, origin: TurnOrigin): boolean =>
    origin === "user" &&
    (db.query("SELECT 1 FROM agent_delegations WHERE child_thread_id = ?").get(threadId) === null ||
      db.query("SELECT 1 FROM turns WHERE thread_id = ? LIMIT 1").get(threadId) !== null);

  const stopRuns = (run: Run, reached: ReachedCap) => {
    const message = pausedMessage(run, reached);
    for (const threadId of run.threadIds.map((id) => ThreadId.make(id))) {
      const active = activeRuns.get(threadId);
      if (!active || active.settling || active.controller.signal.aborted) continue;
      active.parked = message;
      interruptThreadRun(activeRuns, deps.pendingApprovals, threadId, active.turnId);
    }
  };

  return {
    admitTurn: (threadId, origin) => {
      if (!isFromUser(threadId, origin)) requireWithin(threadId);
    },
    admitWorker: (parentThreadId, work) => {
      const run = requireWithin(parentThreadId);
      if (!isReviewWork(work)) return;
      const round = readReviewRounds(db, run).get(parentThreadId);
      const limit = readGovernanceSettings(db).runCaps.maxReviewRounds;
      if (!round || round.endedAt === null || round.count < limit) return;
      const reached = { cap: "review_rounds", used: round.count, limit } as const;
      park(run, reached);
      refuse(run, reached);
    },
    checkSpend: (threadId) => {
      const run = readRun(db, threadId);
      const pause = readOpenPause(db, run.rootId);
      // Whatever still runs after a spend pause is a turn the user asked a worker for.
      if (pause?.cap === "spend") return;
      const reached = capReached(readRunUsage(db, run), readGovernanceSettings(db).runCaps);
      if (reached?.cap !== "spend") return;
      if (!pause) park(run, reached);
      stopRuns(run, reached);
    },
    status: (threadId) => readRunStatus(db, threadId),
    takeResumed: (threadId) => {
      if (!paused.has(threadId) || runRootOf(db, threadId) !== threadId) return [];
      if (readOpenPause(db, threadId)) return [];
      paused.delete(threadId);
      const workers = readRun(db, threadId)
        .threadIds.filter((id) => id !== threadId)
        .map((id) => ThreadId.make(id));
      for (const id of workers) if (hasQueuedTurns(db, id)) deps.startQueue(id);
      return workers;
    },
  };
};
