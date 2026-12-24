import type { Database } from "bun:sqlite";
import type { PrSnapshot, PrWatch } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import type * as EventBus from "../EventBus.ts";
import { diffPrSnapshots, isSamePr } from "./prPolling.ts";
import { PR_WATCH_COLS, type PrWatchRow, readWatch, rowToWatch } from "./prWatchRows.ts";

const listWatching = (db: Database, threadId: ThreadId): ReadonlyArray<PrWatch> =>
  db
    .query<PrWatchRow, [string]>(
      `SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE thread_id = ? AND status = 'watching'`,
    )
    .all(threadId)
    .map(rowToWatch);

/**
 * Records that a worker's result already told the thread about this PR state, so its watch does
 * not wake it for the same outcome. Comments stay unseen, because the result does not carry them.
 */
export const markPrSeenByWatches = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
  snapshot: PrSnapshot,
): void => {
  const now = new Date().toISOString();
  for (const watch of listWatching(db, threadId)) {
    if (!isSamePr(watch.url, snapshot.url)) continue;
    const { shouldSettle } = diffPrSnapshots(watch.lastSnapshot, snapshot, watch.until);
    const seen: PrSnapshot = {
      ...snapshot,
      comments: watch.lastSnapshot?.comments ?? snapshot.comments,
    };
    db.query(
      "UPDATE pr_watches SET status = ?, last_head_sha = ?, last_snapshot_json = ?, last_wake_reason = ?, last_checked_at = ?, updated_at = ? WHERE id = ?",
    ).run(
      shouldSettle ? "settled" : "watching",
      snapshot.headSha,
      JSON.stringify(seen),
      "Reported with the worker's result",
      now,
      now,
      watch.id,
    );
    const updated = readWatch(db, watch.id);
    if (updated) eventBus.publishSync({ kind: "prWatch.updated", watch: updated });
  }
};
