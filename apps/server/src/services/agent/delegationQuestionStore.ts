import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  AgentDelegationQuestion,
  AgentDelegationQuestionKind,
  AgentDelegationQuestionStatus,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentDelegationQuestionId,
  AgentId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import { lookupEnum } from "../rowDecoders.ts";
import { ensureDelegationSchema } from "./delegationSchema.ts";

interface QuestionRow {
  readonly id: string;
  readonly delegation_id: string;
  readonly agent_id: string | null;
  readonly child_thread_id: string;
  readonly parent_thread_id: string;
  readonly parent_turn_id: string | null;
  readonly kind: string;
  readonly question: string;
  readonly attempted: string | null;
  readonly context: string | null;
  readonly status: string;
  readonly answer: string | null;
  readonly error: string | null;
  readonly bounce_number: number;
  readonly created_at: string;
  readonly answered_at: string | null;
}

const QUESTION_KINDS = {
  missing_context: "missing_context",
  test_failure: "test_failure",
  unexpected_error: "unexpected_error",
  plan_conflict: "plan_conflict",
  other: "other",
} as const satisfies Record<AgentDelegationQuestionKind, AgentDelegationQuestionKind>;

const QUESTION_STATUSES = {
  pending: "pending",
  answered: "answered",
  failed: "failed",
  canceled: "canceled",
} as const satisfies Record<AgentDelegationQuestionStatus, AgentDelegationQuestionStatus>;

const QUESTION_COLS =
  "id, delegation_id, agent_id, child_thread_id, parent_thread_id, parent_turn_id, kind, question, attempted, context, status, answer, error, bounce_number, created_at, answered_at";

const rowToQuestion = (row: QuestionRow): AgentDelegationQuestion => ({
  id: AgentDelegationQuestionId.make(row.id),
  delegationId: AgentDelegationId.make(row.delegation_id),
  ...(row.agent_id !== null ? { agentId: AgentId.make(row.agent_id) } : {}),
  childThreadId: ThreadId.make(row.child_thread_id),
  parentThreadId: ThreadId.make(row.parent_thread_id),
  ...(row.parent_turn_id !== null ? { parentTurnId: TurnId.make(row.parent_turn_id) } : {}),
  kind: lookupEnum(QUESTION_KINDS, row.kind) ?? "other",
  question: row.question,
  ...omitUndefined({ attempted: row.attempted ?? undefined, context: row.context ?? undefined }),
  status: lookupEnum(QUESTION_STATUSES, row.status) ?? "pending",
  ...omitUndefined({ answer: row.answer ?? undefined, error: row.error ?? undefined }),
  bounceNumber: row.bounce_number,
  createdAt: row.created_at,
  ...(row.answered_at !== null ? { answeredAt: row.answered_at } : {}),
});

export const insertThreadQuestion = (db: Database, q: AgentDelegationQuestion): void => {
  ensureDelegationSchema(db);
  db.prepare(
    `INSERT INTO agent_delegation_questions (${QUESTION_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    q.id,
    q.delegationId,
    q.agentId ?? null,
    q.childThreadId,
    q.parentThreadId,
    q.parentTurnId ?? null,
    q.kind,
    q.question,
    q.attempted ?? null,
    q.context ?? null,
    q.status,
    q.answer ?? null,
    q.error ?? null,
    q.bounceNumber,
    q.createdAt,
    q.answeredAt ?? null,
  );
};

export const updateThreadQuestionRow = (db: Database, q: AgentDelegationQuestion): void => {
  db.prepare(
    "UPDATE agent_delegation_questions SET parent_turn_id = ?, status = ?, answer = ?, error = ?, answered_at = ? WHERE id = ?",
  ).run(
    q.parentTurnId ?? null,
    q.status,
    q.answer ?? null,
    q.error ?? null,
    q.answeredAt ?? null,
    q.id,
  );
};

const queryQuestions = (db: Database, sql: string, ...params: string[]) =>
  db
    .query<QuestionRow, string[]>(sql)
    .all(...params)
    .map(rowToQuestion);

const queryOneQuestion = (db: Database, sql: string, ...params: string[]) => {
  const row = db.query<QuestionRow, string[]>(sql).get(...params);
  return row ? rowToQuestion(row) : null;
};

export const readThreadQuestionById = (
  db: Database,
  questionId: string,
): AgentDelegationQuestion | null =>
  queryOneQuestion(db, "SELECT * FROM agent_delegation_questions WHERE id = ?", questionId);

export const readPendingThreadQuestionForDelegation = (
  db: Database,
  delegationId: string,
): AgentDelegationQuestion | null =>
  queryOneQuestion(
    db,
    "SELECT * FROM agent_delegation_questions WHERE delegation_id = ? AND status = 'pending' ORDER BY created_at DESC, rowid DESC LIMIT 1",
    delegationId,
  );

export const listQuestionsByDelegationId = (
  db: Database,
  delegationId: string,
): ReadonlyArray<AgentDelegationQuestion> =>
  queryQuestions(
    db,
    "SELECT * FROM agent_delegation_questions WHERE delegation_id = ? ORDER BY created_at ASC, rowid ASC",
    delegationId,
  );

export const listPendingQuestionIdsByAgent = (
  db: Database,
  agentId: string,
): ReadonlyArray<AgentDelegationQuestionId> =>
  db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM agent_delegation_questions WHERE agent_id = ? AND status = 'pending'",
    )
    .all(agentId)
    .map((row) => AgentDelegationQuestionId.make(row.id));
