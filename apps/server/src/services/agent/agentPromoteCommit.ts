import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentMemory,
  type PromoteThreadToAgentInput,
  type Project,
  THREAD_TITLE_MAX_LENGTH,
  type Thread,
} from "@scuttle/contracts";
import { formatAgentName } from "@scuttle/shared/agentName";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { type AgentId, AgentMemoryId, type ThreadId } from "@scuttle/shared/ids";
import { readThreadById, renameThreadRow } from "../threadStore.ts";
import { insertAgentWithCaptain, syncAgentCaptain } from "./agentCaptainSync.ts";
import { defaultInstructionsMd } from "./agentPrompts.ts";
import {
  promotionBlock,
  promotionRevision,
  type PromotionSeed,
  seedMemoryDrafts,
  truncateClean,
} from "./agentPromote.ts";
import { writeScratchpad } from "./agentScratchpadStore.ts";
import {
  insertMemory,
  readAgentById,
  readAgentByPrimaryThreadId,
  updateAgentRow,
} from "./agentStore.ts";
import { AgentServiceError, notFound } from "./errors.ts";

export type CommitOutcome =
  | {
      readonly _tag: "committed";
      readonly agent: Agent;
      readonly memories: ReadonlyArray<AgentMemory>;
      readonly renamed: Thread | null;
      readonly previousCaptain: ThreadId | undefined;
    }
  | { readonly _tag: "rejected"; readonly error: AgentServiceError };

export interface CommitInput {
  readonly threadId: ThreadId;
  readonly agentId: AgentId;
  readonly project: Pick<Project, "name" | "path">;
  readonly input: PromoteThreadToAgentInput;
  readonly seed: PromotionSeed | null;
  readonly revision: string;
}

const DELEGATION_TREE_SQL = `WITH RECURSIVE tree(id, child_thread_id) AS (
  SELECT id, child_thread_id FROM agent_delegations WHERE parent_thread_id = ?
  UNION
  SELECT d.id, d.child_thread_id FROM agent_delegations d JOIN tree t ON d.parent_thread_id = t.child_thread_id
)`;

const adoptDelegationTree = (db: Database, agentId: AgentId, threadId: ThreadId): void => {
  db.prepare(
    `${DELEGATION_TREE_SQL} UPDATE agent_delegations SET agent_id = ? WHERE id IN (SELECT id FROM tree)`,
  ).run(threadId, agentId);
  db.prepare(
    `${DELEGATION_TREE_SQL} UPDATE agent_delegation_questions SET agent_id = ? WHERE delegation_id IN (SELECT id FROM tree)`,
  ).run(threadId, agentId);
};

const buildAgent = (thread: Thread, input: CommitInput): Agent => {
  const explicitName = input.input.name?.trim();
  const name =
    explicitName ||
    input.seed?.name ||
    thread.title.trim() ||
    formatAgentName(input.project.name, "Agent");
  const now = new Date().toISOString();
  return {
    id: input.agentId,
    kind: "lead",
    projectId: thread.projectId,
    projectName: input.project.name,
    projectPath: input.project.path,
    name,
    avatar: deriveBotAvatar(input.agentId),
    purpose: input.input.purpose?.trim() || input.seed?.purpose || "",
    primaryThreadId: thread.id,
    runtime: thread.runtime,
    modelSelection: thread.modelSelection,
    modelStack: { agent: thread.modelSelection },
    instructionsMd: defaultInstructionsMd(name, input.project.name, input.project.path),
    pinned: false,
    needsAttention: false,
    ...(thread.environment ? { environment: thread.environment } : {}),
    createdAt: now,
    updatedAt: now,
  };
};

const buildMemories = (agent: Agent, seed: PromotionSeed | null): ReadonlyArray<AgentMemory> =>
  seedMemoryDrafts(seed).map((memory): AgentMemory => ({
    id: AgentMemoryId.make(crypto.randomUUID()),
    agentId: agent.id,
    category: memory.category,
    title: memory.title,
    content: memory.content,
    pinned: memory.pinned,
    source: "agent",
    hitCount: 0,
    createdAt: agent.createdAt,
    updatedAt: agent.createdAt,
  }));

const rejected = (error: AgentServiceError): CommitOutcome => ({ _tag: "rejected", error });

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "SQLITE_CONSTRAINT_UNIQUE";

const commitInTransaction = (db: Database, input: CommitInput): CommitOutcome => {
  const thread = readThreadById(db, input.threadId);
  if (!thread) return rejected(notFound("Thread", input.threadId));
  const block = promotionBlock(db, thread);
  if (block) return rejected(block);
  const existing = readAgentByPrimaryThreadId(db, thread.id);
  if (promotionRevision(db, thread, existing?.id) !== input.revision) {
    return rejected(
      new AgentServiceError({
        reason: "conflict",
        detail: "Thread changed while preparing agent promotion. Please try again.",
      }),
    );
  }

  const explicitName = input.input.name?.trim();
  const agent = existing
    ? {
        ...existing,
        name: explicitName || existing.name,
        purpose: input.input.purpose?.trim() ?? existing.purpose,
        updatedAt: new Date().toISOString(),
      }
    : buildAgent(thread, input);
  const memories = buildMemories(agent, input.seed);
  if (thread.captainThreadId)
    db.query("UPDATE threads SET captain_thread_id=NULL WHERE id=?").run(thread.id);
  if (existing) {
    updateAgentRow(db, agent);
    syncAgentCaptain(db, agent);
  } else {
    insertAgentWithCaptain(db, agent);
  }
  adoptDelegationTree(db, agent.id, thread.id);
  for (const memory of memories) insertMemory(db, memory);
  const scratchpad = input.seed?.scratchpad ?? "";
  if (scratchpad.length > 0) {
    writeScratchpad(db, agent.id, { content: scratchpad, mode: "replace" }, agent.createdAt);
  }
  const renamed = explicitName
    ? renameThreadRow(db, thread.id, truncateClean(explicitName, THREAD_TITLE_MAX_LENGTH))
    : null;

  return {
    _tag: "committed",
    agent: readAgentById(db, agent.id) ?? agent,
    memories,
    renamed,
    previousCaptain: thread.captainThreadId,
  };
};

/** Checks, Bot row, delegation adoption, seeding, and the thread rename land together or not at all. */
export const commitPromotion = (db: Database, input: CommitInput): CommitOutcome => {
  try {
    return db.transaction(() => commitInTransaction(db, input)).immediate();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = readAgentByPrimaryThreadId(db, input.threadId);
    return rejected(
      new AgentServiceError({
        reason: "conflict",
        detail: existing
          ? `This thread is already the home of agent "${existing.name}".`
          : "This thread was promoted to an agent at the same time. Please try again.",
      }),
    );
  }
};
