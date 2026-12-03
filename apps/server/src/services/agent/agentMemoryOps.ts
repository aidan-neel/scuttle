import type { Database } from "bun:sqlite";
import type { Agent, AgentMemory, CreateMemoryInput, UpdateMemoryInput } from "@scuttle/contracts";
import { type AgentId, AgentMemoryId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import {
  deleteMemoryRow,
  findActiveMemoryByNormalizedTitle,
  insertMemory,
  listMemories,
  readMemoryById,
  searchMemories as searchMemoriesStore,
  updateMemoryRow,
} from "./agentStore.ts";
import { recordMemoryAccess } from "./agentMemoryStore.ts";
import { AgentServiceError } from "./errors.ts";

export const makeAgentMemoryOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
}) => {
  const { db, eventBus, requireAgent } = deps;

  const list = Effect.fn("AgentService.listMemories")(function* (agentId: AgentId, query?: string) {
    yield* requireAgent(agentId);
    if (!query || query.trim().length === 0) return listMemories(db, agentId, 100);
    const now = new Date().toISOString();
    const hits = searchMemoriesStore(db, agentId, query, 100);
    recordMemoryAccess(
      db,
      hits.map((m) => m.id),
      now,
    );
    return hits.map((m) => ({ ...m, hitCount: (m.hitCount ?? 0) + 1, lastAccessedAt: now }));
  });

  const search = Effect.fn("AgentService.searchMemories")(function* (
    agentId: AgentId,
    query: string,
    limit = 20,
  ) {
    yield* requireAgent(agentId);
    return searchMemoriesStore(db, agentId, query, limit);
  });

  /** The listed memories that are still active. An id replaced earlier is skipped, so retries work. */
  const requireReplaceable = Effect.fn("AgentService.requireReplaceableMemories")(function* (
    agentId: AgentId,
    memoryIds: ReadonlyArray<AgentMemoryId>,
  ) {
    const active: AgentMemory[] = [];
    for (const memoryId of new Set(memoryIds)) {
      const memory = readMemoryById(db, agentId, memoryId);
      if (!memory) {
        return yield* new AgentServiceError({
          reason: "invalid",
          detail: `Cannot supersede memory "${memoryId}": this Bot has no memory with that id. Nothing was saved. Find valid ids with scuttle_memory_list and save again.`,
        });
      }
      if (!memory.supersededAt) active.push(memory);
    }
    return active;
  });

  const create = Effect.fn("AgentService.createMemory")(function* (
    agentId: AgentId,
    input: CreateMemoryInput,
  ) {
    yield* requireAgent(agentId);
    const replaced = yield* requireReplaceable(agentId, input.supersedes ?? []);
    const now = new Date().toISOString();
    const title = input.title.trim();
    const content = input.content.trim();
    const pinned = (input.pinned ?? false) || replaced.some((old) => old.pinned);
    const sameTitle = findActiveMemoryByNormalizedTitle(db, agentId, input.category, title);
    const existing = replaced.some((old) => old.id === sameTitle?.id) ? null : sameTitle;
    const saved: AgentMemory = existing
      ? { ...existing, title, content, pinned: existing.pinned || pinned, updatedAt: now }
      : {
          id: AgentMemoryId.make(crypto.randomUUID()),
          agentId,
          category: input.category,
          title,
          content,
          pinned,
          source: input.source ?? "user",
          hitCount: 0,
          createdAt: now,
          updatedAt: now,
        };
    const memory = replaced[0] ? { ...saved, supersedesId: replaced[0].id } : saved;
    db.transaction(() => {
      for (const old of replaced) updateMemoryRow(db, { ...old, supersededAt: now });
      if (existing) updateMemoryRow(db, memory);
      else insertMemory(db, memory);
    })();
    for (const old of replaced) {
      eventBus.publishSync({ kind: "agent.memory.deleted", agentId, memoryId: old.id });
    }
    eventBus.publishSync({ kind: "agent.memory.upserted", memory });
    return memory;
  });

  const update = Effect.fn("AgentService.updateMemory")(function* (
    agentId: AgentId,
    memoryId: AgentMemoryId,
    input: UpdateMemoryInput,
  ) {
    yield* requireAgent(agentId);
    const existing = readMemoryById(db, agentId, memoryId);
    if (!existing) {
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Memory "${memoryId}" was not found.`,
      });
    }
    const updated: AgentMemory = {
      ...existing,
      category: input.category ?? existing.category,
      title: input.title?.trim() || existing.title,
      content: input.content?.trim() || existing.content,
      pinned: input.pinned ?? existing.pinned,
      updatedAt: new Date().toISOString(),
    };
    updateMemoryRow(db, updated);
    eventBus.publishSync({ kind: "agent.memory.upserted", memory: updated });
    return updated;
  });

  const remove = Effect.fn("AgentService.deleteMemory")(function* (
    agentId: AgentId,
    memoryId: AgentMemoryId,
  ) {
    yield* requireAgent(agentId);
    const existing = readMemoryById(db, agentId, memoryId);
    if (!existing) {
      return yield* new AgentServiceError({
        reason: "not-found",
        detail: `Memory "${memoryId}" was not found.`,
      });
    }
    deleteMemoryRow(db, agentId, memoryId);
    eventBus.publishSync({ kind: "agent.memory.deleted", agentId, memoryId });
  });

  return { list, search, create, update, remove };
};
