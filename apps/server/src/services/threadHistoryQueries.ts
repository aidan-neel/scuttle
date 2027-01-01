import type { Database } from "bun:sqlite";
import type { ActivityItem, PendingApproval, Thread, ThreadTurn } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { buildThreadHistorySqlFilter } from "./threadHistoryFilters.ts";
import type { ThreadRow } from "./threadStore.ts";
import { hydrateThreads } from "./threadStore.ts";
import {
  type ActivityRow,
  type ApprovalRow,
  type TurnRow,
  decodeTurnRows,
  groupByTurn,
  rowToActivity,
  rowToApproval,
  SELECT_TURN,
  toolActivityCountsFor,
} from "./turnQueries.ts";
import type { ThreadListPageOptions, ThreadListPageResult } from "./threadServiceTypes.ts";

interface ThreadHistoryRow extends ThreadRow {
  readonly turn_count: number;
}

const THREAD_HISTORY_SELECT = `
  SELECT t.*, c.thread_id AS captain_id,d.parent_thread_id AS worker_parent_id, d.title AS worker_title,
    COALESCE((SELECT SUM(cost_usd) FROM turns WHERE thread_id = t.id), 0) AS cost_usd,
    (SELECT COUNT(*) FROM turns tc WHERE tc.thread_id = t.id) AS turn_count
  FROM threads t
  LEFT JOIN thread_captains c ON c.thread_id=t.id
  LEFT JOIN agent_delegations d ON d.id = (
    SELECT id FROM agent_delegations WHERE child_thread_id = t.id ORDER BY created_at DESC LIMIT 1
  )
`;

const CursorSchema = Schema.Struct({
  updatedAt: Schema.String,
  id: Schema.String,
});
type ListCursor = typeof CursorSchema.Type;

const encodeCursor = (thread: Pick<Thread, "id" | "updatedAt">): string =>
  Buffer.from(JSON.stringify({ updatedAt: thread.updatedAt, id: thread.id })).toString("base64url");

const decodeCursor = (raw: string): ListCursor => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return Schema.decodeUnknownSync(CursorSchema)(parsed);
  } catch {
    throw new Error(
      "Invalid `cursor` value. Pass the `nextCursor` from an earlier scuttle_thread_list call.",
    );
  }
};

export const listThreadsHistoryPage = (
  db: Database,
  options: ThreadListPageOptions,
): ThreadListPageResult => {
  const limit = Math.max(1, Math.min(100, Math.trunc(options.limit)));
  const cursor = options.cursor === undefined ? null : decodeCursor(options.cursor);
  const filter = buildThreadHistorySqlFilter("t", options, "t.updated_at");
  const baseWhere = filter.clauses.length === 0 ? "" : `WHERE ${whereClauses(filter.clauses)}`;
  const totalRow = db
    .query<{ readonly n: number }, string[]>(`SELECT COUNT(*) AS n FROM threads t ${baseWhere}`)
    .get(...filter.params);
  const totalCount = totalRow?.n ?? 0;

  const pageClauses = [...filter.clauses];
  const pageParams = [...filter.params];
  if (cursor !== null) {
    pageClauses.push("(t.updated_at < ? OR (t.updated_at = ? AND t.id < ?))");
    pageParams.push(cursor.updatedAt, cursor.updatedAt, cursor.id);
  }
  const pageWhere = pageClauses.length === 0 ? "" : `WHERE ${whereClauses(pageClauses)}`;
  const rows = db
    .query<ThreadHistoryRow, Array<string | number>>(
      `${THREAD_HISTORY_SELECT} ${pageWhere} ORDER BY t.updated_at DESC, t.id DESC LIMIT ?`,
    )
    .all(...pageParams, limit + 1);
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const threads = hydrateThreads(db, pageRows).map((thread, index) => ({
    ...thread,
    turnCount: pageRows[index]!.turn_count,
  }));
  const last = threads.at(-1);

  return {
    threads,
    totalCount,
    hasMore,
    nextCursor: hasMore && last !== undefined ? encodeCursor(last) : null,
  };
};

const whereClauses = (clauses: ReadonlyArray<string>): string =>
  clauses.map((clause) => `(${clause})`).join(" AND ");

const placeholders = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

export interface PositionedThreadTurn extends ThreadTurn {
  readonly position: number;
}

export interface ThreadTurnHistoryWindow {
  readonly turns: ReadonlyArray<PositionedThreadTurn>;
  readonly toolActivityCounts: ReadonlyMap<string, number>;
  readonly totalTurns: number;
  readonly hasMore: boolean;
  readonly earlierPosition: number | null;
  readonly nextPosition: number | null;
}

const countTurns = (db: Database, threadId: string): number =>
  db
    .query<{ readonly n: number }, [string]>("SELECT COUNT(*) AS n FROM turns WHERE thread_id = ?")
    .get(threadId)?.n ?? 0;

const existsTurn = (db: Database, threadId: string, comparison: "<" | ">", seq: number): boolean =>
  db
    .query<{ readonly present: number }, [string, number]>(
      `SELECT 1 AS present FROM turns WHERE thread_id = ? AND seq ${comparison} ? LIMIT 1`,
    )
    .get(threadId, seq) !== null;

export const readThreadTurnHistory = (
  db: Database,
  thread: Thread,
  options: {
    readonly turnLimit: number;
    readonly includeActivities: boolean;
    readonly beforePosition?: number | undefined;
    readonly afterPosition?: number | undefined;
    readonly turnId?: string | undefined;
  },
): ThreadTurnHistoryWindow => {
  const limit = Math.max(1, Math.trunc(options.turnLimit));
  let turnRows: TurnRow[];
  let paginationMode: "newest" | "before" | "after" | "single" = "newest";

  if (options.turnId !== undefined) {
    paginationMode = "single";
    turnRows = db
      .query<TurnRow, [string, string]>(`${SELECT_TURN} WHERE t.thread_id = ? AND t.id = ?`)
      .all(thread.id, options.turnId);
    if (turnRows.length === 0) {
      throw new Error(`Turn "${options.turnId}" was not found in thread "${thread.id}".`);
    }
  } else if (options.afterPosition !== undefined) {
    paginationMode = "after";
    turnRows = db
      .query<TurnRow, [string, number, number]>(
        `${SELECT_TURN} WHERE t.thread_id = ? AND t.seq > ? ORDER BY t.seq ASC LIMIT ?`,
      )
      .all(thread.id, options.afterPosition, limit);
  } else if (options.beforePosition !== undefined) {
    paginationMode = "before";
    turnRows = db
      .query<TurnRow, [string, number, number]>(
        `${SELECT_TURN} WHERE t.thread_id = ? AND t.seq < ? ORDER BY t.seq DESC LIMIT ?`,
      )
      .all(thread.id, options.beforePosition, limit)
      .toReversed();
  } else {
    turnRows = db
      .query<TurnRow, [string, number]>(
        `${SELECT_TURN} WHERE t.thread_id = ? ORDER BY t.seq DESC LIMIT ?`,
      )
      .all(thread.id, limit)
      .toReversed();
  }

  const totalTurns = countTurns(db, thread.id);
  const positions = new Map(turnRows.map((row) => [row.id, row.seq]));
  const seqs = turnRows.map((row) => row.seq);
  const minSeq = seqs.length > 0 ? Math.min(...seqs) : null;
  const maxSeq = seqs.length > 0 ? Math.max(...seqs) : null;
  const hasOlder = minSeq !== null && existsTurn(db, thread.id, "<", minSeq);
  const hasNewer = maxSeq !== null && existsTurn(db, thread.id, ">", maxSeq);
  const earlierPosition = hasOlder ? minSeq : null;
  const nextPosition = hasNewer ? maxSeq : null;
  const hasMore =
    paginationMode === "after" ? hasNewer : paginationMode === "single" ? false : hasOlder;

  if (turnRows.length === 0) {
    return {
      turns: [],
      toolActivityCounts: new Map(),
      totalTurns,
      hasMore: false,
      earlierPosition: null,
      nextPosition: null,
    };
  }

  const turnIds = turnRows.map((row) => row.id);
  const inTurns = placeholders(turnIds.length);
  const activitiesByTurn: ReadonlyMap<string, ActivityItem[]> = options.includeActivities
    ? groupByTurn(
        db
          .query<ActivityRow, string[]>(
            `SELECT * FROM activities WHERE turn_id IN (${inTurns}) ORDER BY seq ASC`,
          )
          .all(...turnIds),
        rowToActivity,
      )
    : new Map<string, ActivityItem[]>();
  const approvalsByTurn: ReadonlyMap<string, PendingApproval[]> = groupByTurn(
    db
      .query<ApprovalRow, string[]>(
        `SELECT * FROM approvals WHERE turn_id IN (${inTurns}) ORDER BY created_at ASC`,
      )
      .all(...turnIds),
    rowToApproval,
  );
  const turns = decodeTurnRows(
    turnRows,
    thread.modelSelection,
    activitiesByTurn,
    approvalsByTurn,
  ).map((turn) => ({ ...turn, position: positions.get(turn.id) ?? 0 }));

  return {
    turns,
    toolActivityCounts: options.includeActivities ? new Map() : toolActivityCountsFor(db, turnIds),
    totalTurns,
    hasMore,
    earlierPosition,
    nextPosition,
  };
};
