import type { Database } from "bun:sqlite";
import {
  type AgentScratchpad,
  SCRATCHPAD_MAX_CHARS,
  type WriteScratchpadInput,
} from "@scuttle/contracts";
import { AgentId } from "@scuttle/shared/ids";
import { type ContextItem, saveShownItems, toShownItems } from "./turnContextItems.ts";

export const readScratchpad = (db: Database, agentId: string): AgentScratchpad => {
  const row = db
    .query<{ readonly content: string; readonly updated_at: string }, [string]>(
      "SELECT content, updated_at FROM agent_scratchpads WHERE agent_id = ?",
    )
    .get(agentId);
  return {
    agentId: AgentId.make(agentId),
    content: row?.content ?? "",
    ...(row ? { updatedAt: row.updated_at } : {}),
  };
};

/** An append that would overflow the pad keeps its newest lines. */
export const nextScratchpadContent = (current: string, input: WriteScratchpadInput): string => {
  const incoming = input.content.trim();
  if (input.mode !== "append") return incoming;
  if (incoming.length === 0) return current;
  const joined = current.trim().length > 0 ? `${current.trimEnd()}\n${incoming}` : incoming;
  if (joined.length <= SCRATCHPAD_MAX_CHARS) return joined;
  const tail = joined.slice(joined.length - SCRATCHPAD_MAX_CHARS);
  const lineStart = tail.indexOf("\n");
  return lineStart === -1 ? tail : tail.slice(lineStart + 1);
};

export const writeScratchpad = (
  db: Database,
  agentId: string,
  input: WriteScratchpadInput,
  now: string,
): AgentScratchpad => {
  const content = nextScratchpadContent(readScratchpad(db, agentId).content, input);
  db.prepare(
    `INSERT INTO agent_scratchpads (agent_id, content, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(agent_id) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`,
  ).run(agentId, content, now);
  return { agentId: AgentId.make(agentId), content, updatedAt: now };
};

export const SCRATCHPAD_ITEM_KEY = "scratchpad";

/** The pad as turn context. An empty pad is not shown. */
export const scratchpadContextItem = (pad: AgentScratchpad): ContextItem | null =>
  pad.content.trim().length === 0
    ? null
    : {
        key: SCRATCHPAD_ITEM_KEY,
        text: [
          `Your working scratchpad${pad.updatedAt ? ` (updated ${pad.updatedAt})` : ""}. It survives context resets. Keep it current with scuttle_scratchpad_write.`,
          pad.content,
        ].join("\n"),
      };

/** The Bot wrote the pad itself, so its live session already knows what the pad says. */
export const markScratchpadSeen = (db: Database, threadId: string, pad: AgentScratchpad): void => {
  const item = scratchpadContextItem(pad);
  const epoch = db
    .query<{ readonly session_epoch: number }, [string]>(
      "SELECT session_epoch FROM threads WHERE id = ?",
    )
    .get(threadId)?.session_epoch;
  if (item === null || epoch === undefined) return;
  saveShownItems(db, threadId, epoch, toShownItems([item]));
};
