/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  appendHistoryEntry,
  COMPOSER_HISTORY_KEY,
  COMPOSER_HISTORY_LIMIT,
  type HistoryBrowse,
  IDLE_HISTORY,
  parseComposerHistory,
  readComposerHistory,
  reconcileHistoryBrowse,
  recordHistoryPrompt,
  stepHistoryDown,
  stepHistoryUp,
} from "../../../src/components/home/composerHistory.ts";
import type { DraftStorage } from "../../../src/components/home/composerDrafts.ts";

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  const storage: DraftStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
  return { storage, data };
};

const throwingStorage: DraftStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

const recallText = (step: ReturnType<typeof stepHistoryUp<string>>) =>
  step?.kind === "recall" ? step.text : null;

describe("appendHistoryEntry", () => {
  test("appends new prompts in send order", () => {
    expect(appendHistoryEntry(appendHistoryEntry([], "one"), "two")).toEqual(["one", "two"]);
  });

  test("dedupes consecutive identical prompts but keeps non-consecutive repeats", () => {
    const entries = ["one", "two"];
    expect(appendHistoryEntry(entries, "two")).toBe(entries);
    expect(appendHistoryEntry(entries, "one")).toEqual(["one", "two", "one"]);
  });

  test("ignores empty and whitespace-only prompts", () => {
    const entries = ["one"];
    expect(appendHistoryEntry(entries, "")).toBe(entries);
    expect(appendHistoryEntry(entries, "  \n\t ")).toBe(entries);
  });

  test("caps at the history limit, dropping the oldest", () => {
    const full = Array.from({ length: COMPOSER_HISTORY_LIMIT }, (_, i) => `p${i}`);
    const next = appendHistoryEntry(full, "newest");
    expect(next).toHaveLength(COMPOSER_HISTORY_LIMIT);
    expect(next[0]).toBe("p1");
    expect(next.at(-1)).toBe("newest");
  });
});

describe("parseComposerHistory", () => {
  test("returns empty for missing, malformed, or non-array payloads", () => {
    expect(parseComposerHistory(null)).toEqual([]);
    expect(parseComposerHistory("{not json")).toEqual([]);
    expect(parseComposerHistory(JSON.stringify({ a: 1 }))).toEqual([]);
  });

  test("drops non-string and blank entries and trims to the limit", () => {
    expect(parseComposerHistory(JSON.stringify(["a", 3, null, "  ", "b"]))).toEqual(["a", "b"]);
    const many = Array.from({ length: COMPOSER_HISTORY_LIMIT + 5 }, (_, i) => `p${i}`);
    const parsed = parseComposerHistory(JSON.stringify(many));
    expect(parsed).toHaveLength(COMPOSER_HISTORY_LIMIT);
    expect(parsed[0]).toBe("p5");
  });
});

describe("recordHistoryPrompt / readComposerHistory", () => {
  test("persists under the versioned key and reads back", () => {
    const { storage, data } = memoryStorage();
    recordHistoryPrompt("first", storage);
    recordHistoryPrompt("second", storage);
    recordHistoryPrompt("second", storage);
    expect(JSON.parse(data.get(COMPOSER_HISTORY_KEY) ?? "[]")).toEqual(["first", "second"]);
    expect(readComposerHistory(storage)).toEqual(["first", "second"]);
  });

  test("does not write when nothing changes", () => {
    const { storage, data } = memoryStorage();
    recordHistoryPrompt("   ", storage);
    expect(data.has(COMPOSER_HISTORY_KEY)).toBe(false);
  });

  test("recovers from corrupt stored data", () => {
    const { storage } = memoryStorage({ [COMPOSER_HISTORY_KEY]: "nope" });
    expect(recordHistoryPrompt("fresh", storage)).toEqual(["fresh"]);
    expect(readComposerHistory(storage)).toEqual(["fresh"]);
  });

  test("degrades gracefully when storage is unavailable or throws", () => {
    expect(readComposerHistory(null)).toEqual([]);
    expect(recordHistoryPrompt("hi", null)).toEqual(["hi"]);
    expect(readComposerHistory(throwingStorage)).toEqual([]);
    expect(() => recordHistoryPrompt("hi", throwingStorage)).not.toThrow();
  });
});

describe("history navigation", () => {
  const entries = ["oldest", "middle", "newest"];

  test("up from idle with no history does nothing", () => {
    expect(stepHistoryUp(IDLE_HISTORY, [], "draft")).toBeNull();
  });

  test("down while idle does nothing", () => {
    expect(stepHistoryDown<string>(IDLE_HISTORY)).toBeNull();
  });

  test("up recalls newest first, stashing the draft, then steps older", () => {
    const first = stepHistoryUp(IDLE_HISTORY, entries, "my draft");
    expect(recallText(first)).toBe("newest");
    expect(first?.browse).toEqual({ kind: "browsing", entries, index: 2, stash: "my draft" });

    const second = first && stepHistoryUp(first.browse, ["ignored"], "other");
    expect(recallText(second)).toBe("middle");
    expect(second?.browse.kind === "browsing" && second.browse.stash).toBe("my draft");

    const third = second && stepHistoryUp(second.browse, entries, "other");
    expect(recallText(third)).toBe("oldest");
    expect(third && stepHistoryUp(third.browse, entries, "other")).toBeNull();
  });

  test("down steps newer and restores the stash past the newest entry", () => {
    const browse: HistoryBrowse<string> = { kind: "browsing", entries, index: 1, stash: "draft" };
    const newer = stepHistoryDown(browse);
    expect(newer?.kind === "recall" && newer.text).toBe("newest");

    const restored = newer && stepHistoryDown(newer.browse);
    expect(restored).toEqual({ kind: "restore", browse: IDLE_HISTORY, stash: "draft" });
  });

  test("places the caret at the start for multiline recalls when stepping up", () => {
    const step = stepHistoryUp(IDLE_HISTORY, ["line one\nline two"], "");
    expect(step?.kind === "recall" && step.caret).toBe("start");
    const single = stepHistoryUp(IDLE_HISTORY, ["single"], "");
    expect(single?.kind === "recall" && single.caret).toBe("end");
    const down = stepHistoryDown<string>({
      kind: "browsing",
      entries: ["a", "b\nc"],
      index: 0,
      stash: "",
    });
    expect(down?.kind === "recall" && down.caret).toBe("end");
  });

  test("stash can be any value, such as an editor state", () => {
    const stash = { editorState: Symbol("state") };
    const step = stepHistoryUp(IDLE_HISTORY, ["x"], stash);
    const back = step && stepHistoryDown(step.browse);
    expect(back?.kind === "restore" && back.stash).toBe(stash);
  });
});

describe("reconcileHistoryBrowse", () => {
  const browse: HistoryBrowse<string> = {
    kind: "browsing",
    entries: ["a", "b"],
    index: 1,
    stash: "",
  };

  test("keeps browsing while the editor still shows the recalled entry", () => {
    expect(reconcileHistoryBrowse(browse, "b")).toBe(browse);
  });

  test("resets to idle once the user edits the recalled text", () => {
    expect(reconcileHistoryBrowse(browse, "b!")).toBe(IDLE_HISTORY);
    expect(reconcileHistoryBrowse(browse, "")).toBe(IDLE_HISTORY);
  });

  test("idle stays idle", () => {
    expect(reconcileHistoryBrowse(IDLE_HISTORY, "anything")).toBe(IDLE_HISTORY);
  });
});
