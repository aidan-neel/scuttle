import type { Database } from "bun:sqlite";
export const readThreadContextHash = (db: Database, threadId: string): string | null => {
  const row = db
    .query<{ readonly last_context_hash: string | null }, [string]>(
      "SELECT last_context_hash FROM threads WHERE id = ?",
    )
    .get(threadId);
  return row?.last_context_hash ?? null;
};

export const updateThreadContextHash = (
  db: Database,
  threadId: string,
  hash: string | null,
  expectedSessionEpoch?: number,
): void => {
  if (expectedSessionEpoch !== undefined) {
    db.query("UPDATE threads SET last_context_hash = ? WHERE id = ? AND session_epoch = ?").run(
      hash,
      threadId,
      expectedSessionEpoch,
    );
    return;
  }
  db.query("UPDATE threads SET last_context_hash = ? WHERE id = ?").run(hash, threadId);
};
