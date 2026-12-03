import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";

/** A line of turn context that a provider session needs once, and again only when it changes. */
export interface ContextItem {
  readonly key: string;
  readonly text: string;
}

export interface ShownItem {
  readonly key: string;
  readonly hash: string;
}

export const hashContext = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

export const toShownItems = (items: ReadonlyArray<ContextItem>): ReadonlyArray<ShownItem> =>
  items.map(({ key, text }) => ({ key, hash: hashContext(text) }));

/** Content hashes of the items the thread's current provider session has seen, by key. */
export const readShownHashes = (db: Database, threadId: string): ReadonlyMap<string, string> =>
  new Map(
    db
      .query<{ readonly item_key: string; readonly content_hash: string }, [string]>(
        `SELECT i.item_key, i.content_hash FROM thread_context_items i
         JOIN threads t ON t.id = i.thread_id AND t.provider_session_id = i.session_id
         WHERE i.thread_id = ?`,
      )
      .all(threadId)
      .map((row) => [row.item_key, row.content_hash]),
  );

export const selectUnseenItems = <Item extends ContextItem>(
  db: Database,
  threadId: string,
  items: ReadonlyArray<Item>,
): ReadonlyArray<Item> => {
  if (items.length === 0) return items;
  const seen = readShownHashes(db, threadId);
  return items.filter(({ key, text }) => seen.get(key) !== hashContext(text));
};

/** Records what the thread's provider session has seen. A new session starts with nothing seen. */
export const saveShownItems = (
  db: Database,
  threadId: string,
  sessionEpoch: number,
  items: ReadonlyArray<ShownItem>,
): void => {
  if (items.length === 0) return;
  const sessionId = db
    .query<{ readonly provider_session_id: string | null }, [string, number]>(
      "SELECT provider_session_id FROM threads WHERE id = ? AND session_epoch = ?",
    )
    .get(threadId, sessionEpoch)?.provider_session_id;
  if (!sessionId) return;
  db.transaction(() => {
    db.prepare("DELETE FROM thread_context_items WHERE thread_id = ? AND session_id != ?").run(
      threadId,
      sessionId,
    );
    const stmt = db.prepare(
      `INSERT INTO thread_context_items (thread_id, item_key, content_hash, session_id) VALUES (?, ?, ?, ?)
       ON CONFLICT(thread_id, item_key) DO UPDATE SET content_hash = excluded.content_hash`,
    );
    for (const { key, hash } of items) stmt.run(threadId, key, hash, sessionId);
  })();
};
