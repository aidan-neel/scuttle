import type { Database } from "bun:sqlite";
import type {
  AgentDelegationKind,
  AgentModelRole,
  RunBudgetPause,
  RunBudgetStatus,
  RunCaps,
  RunUsage,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import { SLOT_STATUS_SQL } from "../agent/delegationSchema.ts";
import { HELD_SQL } from "../agent/workerHold.ts";
import { decodeBudget } from "../approvalRows.ts";
import { decodeStoredDetail, estimateTurnCost, roundUsd } from "../turnCost.ts";
import { readGovernanceSettings } from "./governanceStore.ts";

/** A thread, every worker under it, and the time the user last started it. */
export interface Run {
  readonly rootId: ThreadId;
  readonly threadIds: ReadonlyArray<string>;
  readonly startedAt: string;
  /** False for a worker whose lead is on another machine, because the user is there too. */
  readonly canAsk: boolean;
}

const REVIEW_ROLES: ReadonlySet<string> = new Set(["review", "panel", "council"]);

export const isReviewWork = (work: {
  readonly kind: AgentDelegationKind;
  readonly role: AgentModelRole;
}): boolean => work.kind === "review" || REVIEW_ROLES.has(work.role);

export const runRootOf = (db: Database, threadId: string): ThreadId => {
  const row = db
    .query<{ readonly id: string }, [string]>(
      `WITH RECURSIVE up(id, depth) AS (
         SELECT ?1, 0
         UNION
         SELECT d.parent_thread_id, up.depth + 1 FROM up
         JOIN agent_delegations d ON d.child_thread_id = up.id
         WHERE up.depth < 32
           AND NOT EXISTS (SELECT 1 FROM inbound_parents i WHERE i.thread_id = d.parent_thread_id)
       )
       SELECT id FROM up ORDER BY depth DESC LIMIT 1`,
    )
    .get(threadId);
  return ThreadId.make(row?.id ?? threadId);
};

export const readRunThreads = (db: Database, rootId: string): ReadonlyArray<string> =>
  db
    .query<{ readonly id: string }, [string]>(
      `WITH RECURSIVE tree(id) AS (
         SELECT ?1
         UNION
         SELECT d.child_thread_id FROM tree
         JOIN agent_delegations d ON d.parent_thread_id = tree.id
       )
       SELECT id FROM tree`,
    )
    .all(rootId)
    .map((row) => row.id);

/** The user's latest message starts a run over, and so do the check-ins and schedules they set up. */
const readRunStart = (db: Database, rootId: string): string =>
  db
    .query<{ readonly started: string | null }, [string]>(
      `SELECT MAX(started) AS started FROM (
         SELECT MAX(started_at) AS started FROM turns
           WHERE thread_id = ?1 AND origin IN ('user', 'checkin')
         UNION ALL
         SELECT MAX(started_at) FROM scheduled_task_runs WHERE thread_id = ?1
       )`,
    )
    .get(rootId)?.started ?? "";

export const readRun = (db: Database, threadId: string): Run => {
  const rootId = runRootOf(db, threadId);
  return {
    rootId,
    threadIds: readRunThreads(db, rootId),
    startedAt: readRunStart(db, rootId),
    canAsk:
      db.query("SELECT 1 FROM agent_delegations WHERE child_thread_id = ?").get(rootId) === null,
  };
};

interface TurnRow {
  readonly status: string;
  readonly cost_usd: number;
  readonly cost_detail_json: string | null;
  readonly model: string | null;
  readonly in_run: number;
}

/** A worker's turn that was already going when the run started over still counts as it spends. */
const readTurns = (db: Database, run: Run): ReadonlyArray<TurnRow> =>
  db
    .query<TurnRow, [string, string, string]>(
      `SELECT status, cost_usd, cost_detail_json, started_at >= ?2 AS in_run,
         json_extract(model_selection_json, '$.model') AS model
       FROM turns
       WHERE thread_id IN (SELECT value FROM json_each(?1))
         AND (started_at >= ?2
           OR (thread_id != ?3 AND (status = 'running' OR completed_at >= ?2)))`,
    )
    .all(JSON.stringify(run.threadIds), run.startedAt, run.rootId);

const spendOf = (turn: TurnRow): number => {
  if (turn.status !== "running" || turn.model === null) return turn.cost_usd;
  const detail = Option.getOrUndefined(decodeStoredDetail(turn.cost_detail_json));
  return estimateTurnCost(turn.model, detail?.turnTotals) ?? turn.cost_usd;
};

interface ReviewRow {
  readonly parent_thread_id: string;
  readonly created_at: string;
  readonly completed_at: string | null;
  readonly batch_id: string | null;
}

interface ReviewRound {
  readonly count: number;
  /** Null while one of its reviewers still works, so another reviewer joins this round. */
  readonly endedAt: string | null;
  readonly batchId: string | null;
}

const joinsRound = (round: ReviewRound | undefined, review: ReviewRow): boolean =>
  round !== undefined &&
  (round.endedAt === null ||
    review.created_at <= round.endedAt ||
    (review.batch_id !== null && review.batch_id === round.batchId));

const laterEnd = (a: string | null, b: string | null): string | null => {
  if (a === null || b === null) return null;
  return a > b ? a : b;
};

/** Each thread's review rounds. Reviewers that share a batch, or overlap, make one round. */
export const readReviewRounds = (db: Database, run: Run): ReadonlyMap<string, ReviewRound> => {
  const reviews = db
    .query<ReviewRow, [string, string]>(
      `SELECT parent_thread_id, created_at, completed_at, batch_id FROM agent_delegations
       WHERE parent_thread_id IN (SELECT value FROM json_each(?1)) AND created_at >= ?2
         AND (kind = 'review' OR role IN ('review', 'panel', 'council')) AND status != 'canceled'
       ORDER BY created_at, rowid`,
    )
    .all(JSON.stringify(run.threadIds), run.startedAt);
  const rounds = new Map<string, ReviewRound>();
  for (const review of reviews) {
    const round = rounds.get(review.parent_thread_id);
    const joined = round !== undefined && joinsRound(round, review);
    rounds.set(review.parent_thread_id, {
      count: (round?.count ?? 0) + (joined ? 0 : 1),
      endedAt: joined ? laterEnd(round.endedAt, review.completed_at) : review.completed_at,
      batchId: review.batch_id,
    });
  }
  return rounds;
};

export const countRunWorkers = (db: Database, threadIds: ReadonlyArray<string>): number =>
  db
    .query<{ readonly total: number }, [string]>(
      `SELECT COUNT(*) AS total FROM agent_delegations
       WHERE parent_thread_id IN (SELECT value FROM json_each(?1)) AND environment_id IS NULL
         AND status IN ${SLOT_STATUS_SQL} AND NOT ${HELD_SQL}`,
    )
    .get(JSON.stringify(threadIds))?.total ?? 0;

export const readRunUsage = (db: Database, run: Run): RunUsage => {
  const turns = readTurns(db, run);
  const rounds = [...readReviewRounds(db, run).values()].map((round) => round.count);
  return {
    spendUsd: roundUsd(turns.reduce((sum, turn) => sum + spendOf(turn), 0)),
    turns: turns.filter((turn) => turn.in_run === 1).length,
    reviewRounds: Math.max(0, ...rounds),
    activeWorkers: countRunWorkers(db, run.threadIds),
  };
};

interface PauseCard {
  readonly created_at: string;
  readonly budget_json: string;
}

/** Only the user's next message ends a pause. A schedule that fires meanwhile does not. */
export const readOpenPause = (db: Database, rootId: string): RunBudgetPause | null => {
  const card = db
    .query<PauseCard, [string]>(
      `SELECT created_at, budget_json FROM approvals
       WHERE thread_id = ? AND budget_json IS NOT NULL
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(rootId);
  if (!card) return null;
  const resumed = db
    .query("SELECT 1 FROM turns WHERE thread_id = ? AND origin = 'user' AND started_at > ? LIMIT 1")
    .get(rootId, card.created_at);
  return resumed === null ? Option.getOrNull(decodeBudget(card.budget_json)) : null;
};

export const capReached = (
  usage: RunUsage,
  caps: RunCaps,
): Pick<RunBudgetPause, "cap" | "used" | "limit"> | null => {
  if (usage.spendUsd >= caps.maxSpendUsd)
    return { cap: "spend", used: usage.spendUsd, limit: caps.maxSpendUsd };
  if (usage.turns >= caps.maxTurns)
    return { cap: "turns", used: usage.turns, limit: caps.maxTurns };
  return null;
};

export const readRunStatus = (db: Database, threadId: string): RunBudgetStatus => {
  const run = readRun(db, threadId);
  const pause = readOpenPause(db, run.rootId);
  if (pause) return pause;
  const usage = readRunUsage(db, run);
  const caps = readGovernanceSettings(db).runCaps;
  const reached = run.canAsk ? null : capReached(usage, caps);
  return reached
    ? { kind: "budget_paused", ...reached, pausedAt: new Date().toISOString(), usage, caps }
    : { kind: "within", usage, caps };
};

export const describeCap = ({
  cap,
  used,
  limit,
}: Pick<RunBudgetPause, "cap" | "used" | "limit">): string => {
  if (cap === "spend") return `$${used.toFixed(2)} of $${limit.toFixed(2)}`;
  return `${used} of ${limit} ${cap === "turns" ? "turns" : "review rounds"}`;
};
