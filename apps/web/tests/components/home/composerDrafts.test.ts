/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  COMPOSER_DRAFT_LIMIT,
  COMPOSER_DRAFT_MAX_CHARS,
  COMPOSER_DRAFTS_KEY,
  createDraftAutosave,
  deleteComposerDraft,
  type DraftStorage,
  parseComposerDrafts,
  readComposerDraft,
  saveComposerDraft,
  upsertDraftEntry,
} from "../../../src/components/home/composerDrafts.ts";

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  let writes = 0;
  const storage: DraftStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1;
      data.set(key, value);
    },
  };
  return { storage, data, writes: () => writes };
};

const throwingStorage: DraftStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("composerDrafts", () => {
  test("saves and reads drafts per key", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:a", "hello", storage);
    saveComposerDraft("agent:b", "world", storage);
    expect(readComposerDraft("thread:a", storage)).toBe("hello");
    expect(readComposerDraft("agent:b", storage)).toBe("world");
    expect(readComposerDraft("home", storage)).toBeNull();
  });

  test("empty or whitespace drafts remove the key", () => {
    const { storage, data } = memoryStorage();
    saveComposerDraft("home", "draft", storage);
    saveComposerDraft("home", "   \n", storage);
    expect(readComposerDraft("home", storage)).toBeNull();
    saveComposerDraft("thread:a", "keep", storage);
    deleteComposerDraft("thread:a", storage);
    expect(readComposerDraft("thread:a", storage)).toBeNull();
    expect(parseComposerDrafts(data.get(COMPOSER_DRAFTS_KEY) ?? null)).toEqual([]);
  });

  test("deleting a missing key does not write", () => {
    const { storage, writes } = memoryStorage();
    deleteComposerDraft("home", storage);
    expect(writes()).toBe(0);
  });

  test("evicts least recently saved drafts past the limit", () => {
    const { storage } = memoryStorage();
    for (let i = 0; i <= COMPOSER_DRAFT_LIMIT; i += 1) {
      saveComposerDraft(`thread:${i}`, `draft ${i}`, storage);
    }
    expect(readComposerDraft("thread:0", storage)).toBeNull();
    expect(readComposerDraft("thread:1", storage)).toBe("draft 1");
    expect(readComposerDraft(`thread:${COMPOSER_DRAFT_LIMIT}`, storage)).toBe(
      `draft ${COMPOSER_DRAFT_LIMIT}`,
    );
  });

  test("re-saving a key moves it to most recent", () => {
    const entries = upsertDraftEntry(
      upsertDraftEntry(upsertDraftEntry([], "a", "1"), "b", "2"),
      "a",
      "3",
    );
    expect(entries).toEqual([
      { key: "b", text: "2" },
      { key: "a", text: "3" },
    ]);
  });

  test("caps draft length", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("home", "x".repeat(COMPOSER_DRAFT_MAX_CHARS + 100), storage);
    expect(readComposerDraft("home", storage)?.length).toBe(COMPOSER_DRAFT_MAX_CHARS);
  });

  test("ignores malformed stored data", () => {
    expect(parseComposerDrafts("not json")).toEqual([]);
    expect(parseComposerDrafts(JSON.stringify({ key: "a" }))).toEqual([]);
    expect(parseComposerDrafts(JSON.stringify([{ key: "a", text: 1 }]))).toEqual([]);
    const { storage } = memoryStorage({ [COMPOSER_DRAFTS_KEY]: "{" });
    expect(readComposerDraft("home", storage)).toBeNull();
    saveComposerDraft("home", "fresh", storage);
    expect(readComposerDraft("home", storage)).toBe("fresh");
  });

  test("degrades gracefully when storage throws or is unavailable", () => {
    expect(readComposerDraft("home", throwingStorage)).toBeNull();
    expect(() => saveComposerDraft("home", "text", throwingStorage)).not.toThrow();
    expect(() => deleteComposerDraft("home", throwingStorage)).not.toThrow();
    expect(readComposerDraft("home", null)).toBeNull();
    expect(() => saveComposerDraft("home", "text", null)).not.toThrow();
  });

  test("reports a draft as saved only when storage accepted it", () => {
    expect(saveComposerDraft("home", "text", memoryStorage().storage)).toBe(true);
    expect(saveComposerDraft("home", "text", throwingStorage)).toBe(false);
    expect(saveComposerDraft("home", "text", null)).toBe(false);
  });
});

describe("createDraftAutosave", () => {
  test("persists a draft still waiting on its delay when the page is hidden", () => {
    const { storage } = memoryStorage();
    const page = new EventTarget();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page });
    autosave.queue("typed just before reload");
    expect(readComposerDraft("thread:a", storage)).toBeNull();
    page.dispatchEvent(new Event("pagehide"));
    expect(readComposerDraft("thread:a", storage)).toBe("typed just before reload");
    autosave.dispose();
  });

  test("does not bring back a sent draft on a later page hide", () => {
    const { storage } = memoryStorage();
    const page = new EventTarget();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page });
    autosave.queue("sent message");
    page.dispatchEvent(new Event("pagehide"));
    deleteComposerDraft("thread:a", storage);
    page.dispatchEvent(new Event("pagehide"));
    expect(readComposerDraft("thread:a", storage)).toBeNull();
    autosave.dispose();
  });

  test("flushes once and stops listening after dispose", () => {
    const { storage, writes } = memoryStorage();
    const page = new EventTarget();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page });
    autosave.queue("kept on unmount");
    autosave.dispose();
    expect(readComposerDraft("thread:a", storage)).toBe("kept on unmount");
    autosave.queue("after dispose");
    page.dispatchEvent(new Event("pagehide"));
    expect(writes()).toBe(1);
    autosave.dispose();
  });
});
