import type { Database } from "bun:sqlite";
import type { ActivityItem } from "@scuttle/contracts";
import { bumpResponseCacheMemoryVersion } from "../responseCache.ts";
import { insertActivityRow, updateActivityRow } from "./turnRunnerHelpers.ts";

interface PendingInsert {
  readonly seq: number;
  item: ActivityItem;
}

export interface PendingActivityRows {
  readonly inserts: ReadonlyArray<PendingInsert>;
  readonly updates: ReadonlyArray<ActivityItem>;
}

export class LiveActivityBuffer {
  private readonly inserts = new Map<string, PendingInsert>();
  private readonly updates = new Map<string, ActivityItem>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(
    private readonly db: Database,
    private readonly flushDelayMs = 150,
  ) {}

  insert(seq: number, item: ActivityItem): void {
    if (this.disposed) return;
    bumpResponseCacheMemoryVersion();
    this.inserts.set(item.id, { seq, item });
    this.scheduleFlush();
  }

  update(item: ActivityItem): void {
    if (this.disposed) return;
    bumpResponseCacheMemoryVersion();
    const pending = this.inserts.get(item.id);
    if (pending !== undefined) pending.item = item;
    else this.updates.set(item.id, item);
    this.scheduleFlush();
  }

  flushTurn(turnId: string): void {
    this.flushWhere((item) => item.turnId === turnId);
  }

  /** Rows a flush would write for one turn, without writing or dropping them. */
  pendingTurnRows(turnId: string): PendingActivityRows {
    const inserts = [...this.inserts.values()].filter((entry) => entry.item.turnId === turnId);
    const updates = [...this.updates.values()].filter((item) => item.turnId === turnId);
    return { inserts, updates };
  }

  /** Drops one turn's buffered rows after they were written inside a caller's transaction. */
  forgetTurn(turnId: string): void {
    for (const [id, entry] of this.inserts) {
      if (entry.item.turnId === turnId) this.inserts.delete(id);
    }
    for (const [id, item] of this.updates) {
      if (item.turnId === turnId) this.updates.delete(id);
    }
  }

  flushThread(threadId: string): void {
    this.flushWhere((item) => item.threadId === threadId);
  }

  flushAll(): void {
    this.clearTimer();
    this.flushWhere(() => true);
  }

  dispose(): void {
    if (this.disposed) return;
    try {
      this.flushAll();
    } catch {
      // The database may already be closed during teardown.
    }
    this.disposed = true;
    this.clearTimer();
    this.inserts.clear();
    this.updates.clear();
  }

  private scheduleFlush(): void {
    if (this.timer !== null || this.disposed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.disposed) return;
      try {
        this.flushWhere(() => true);
      } catch {
        // Pending rows stay buffered for the next flush if SQLite throws transiently.
      }
    }, this.flushDelayMs);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
  }

  private flushWhere(match: (item: ActivityItem) => boolean): void {
    const inserts = [...this.inserts.values()]
      .filter((entry) => match(entry.item))
      .sort((left, right) => left.seq - right.seq);
    const updates = [...this.updates.values()].filter(match);
    if (inserts.length === 0 && updates.length === 0) return;

    this.db.transaction(() => {
      for (const entry of inserts) insertActivityRow(this.db, entry.seq, entry.item);
      for (const item of updates) updateActivityRow(this.db, item);
    })();

    for (const entry of inserts) this.inserts.delete(entry.item.id);
    for (const item of updates) this.updates.delete(item.id);
  }
}
