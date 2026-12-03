import { Database } from "bun:sqlite";
import type { AgentMemory } from "@scuttle/contracts";
import { AgentId, AgentMemoryId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { insertMemory } from "../../src/services/agent/agentMemoryStore.ts";

export const BOT_ID = "agent-1";

/** A migrated database holding only memories, so their timestamps and counts can be chosen. */
export const makeMemoryDb = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  let count = 0;
  const add = (title: string, content: string, rest: Partial<AgentMemory> = {}): AgentMemory => {
    count += 1;
    const at = new Date(Date.UTC(2026, 0, 1, 0, count)).toISOString();
    const memory: AgentMemory = {
      id: AgentMemoryId.make(`mem-${count}`),
      agentId: AgentId.make(BOT_ID),
      category: "fact",
      title,
      content,
      pinned: false,
      source: "agent",
      hitCount: 0,
      createdAt: at,
      updatedAt: at,
      ...rest,
    };
    insertMemory(db, memory);
    return memory;
  };
  return { db, add };
};
