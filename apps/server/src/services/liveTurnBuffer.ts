import type { Database } from "bun:sqlite";
import type { ThreadTurn } from "@scuttle/contracts";
import { bumpResponseCacheMemoryVersion } from "../responseCache.ts";

export class Transcript {
  private chunks: string[] = [];
  private size = 0;
  get length() {
    return this.size;
  }

  append(text: string) {
    if (!text) return;
    this.chunks.push(text);
    this.size += text.length;
  }

  read(): string {
    if (this.chunks.length > 1) this.chunks = [this.chunks.join("")];
    return this.chunks[0] ?? "";
  }
}

type Text = string | Transcript;
const read = (text: Text) => (typeof text === "string" ? text : text.read());

interface LiveTurnEntry {
  assistantText: Text;
  thinkingText: Text;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

// Each flush rewrites the whole turn row, so its cost grows with the reply and adds up across
// workers. Reads overlay the buffer, and only a crash can lose text newer than this.
const FLUSH_DELAY_MS = 1_000;

const UPDATE_TURN_TEXT_SQL =
  "UPDATE turns SET assistant_message = ?, thinking_text = ? WHERE id = ?";

export class LiveTurnBuffer {
  private readonly entries = new Map<string, LiveTurnEntry>();
  private disposed = false;

  constructor(
    private readonly db: Database,
    private readonly flushDelayMs = FLUSH_DELAY_MS,
  ) {}

  /** The `turn.delta` published with each update is what invalidates cached responses. */
  update(turnId: string, assistantText: Text, thinkingText: Text): void {
    if (this.disposed) return;
    let entry = this.entries.get(turnId);
    if (!entry) {
      entry = {
        assistantText,
        thinkingText,
        dirty: true,
        timer: null,
      };
      this.entries.set(turnId, entry);
    } else {
      entry.assistantText = assistantText;
      entry.thinkingText = thinkingText;
      entry.dirty = true;
    }
    if (entry.timer === null) {
      entry.timer = setTimeout(() => {
        entry.timer = null;
        if (!this.disposed) {
          try {
            this.flush(turnId);
          } catch {
            // Entry stays dirty for the next flush if SQLite throws transiently.
          }
        }
      }, this.flushDelayMs);
    }
  }

  flush(turnId: string): void {
    const entry = this.entries.get(turnId);
    if (!entry) return;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (!entry.dirty) return;
    this.db
      .query(UPDATE_TURN_TEXT_SQL)
      .run(read(entry.assistantText), read(entry.thinkingText), turnId);
    entry.dirty = false;
  }

  flushAll(): void {
    for (const turnId of this.entries.keys()) {
      try {
        this.flush(turnId);
      } catch {
        // Continue flushing remaining turns if one write fails.
      }
    }
  }

  delete(turnId: string): void {
    const entry = this.entries.get(turnId);
    if (!entry) return;
    bumpResponseCacheMemoryVersion();
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.entries.delete(turnId);
  }

  assistantMessageLength(turnId: string): number {
    const live = this.entries.get(turnId);
    if (live) return live.assistantText.length;

    const row = this.db
      .query<{ assistant_message: string }, [string]>(
        "SELECT assistant_message FROM turns WHERE id = ?",
      )
      .get(turnId);

    return row?.assistant_message.length ?? 0;
  }

  overlayTurn(turn: ThreadTurn): ThreadTurn {
    const entry = this.entries.get(turn.id);
    if (!entry) return turn;
    return {
      ...turn,
      assistantMessage: read(entry.assistantText),
      thinkingText: read(entry.thinkingText),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.flushAll();
    } catch {
      // Database may already be closed during teardown.
    }
    for (const entry of this.entries.values()) {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
    }
    this.entries.clear();
  }
}
