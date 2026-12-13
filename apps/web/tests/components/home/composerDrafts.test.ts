/// <reference types="bun" />
import { describe, expect, spyOn, test } from "bun:test";
import {
  adoptComposerDraft,
  COMPOSER_DRAFT_LIMIT,
  COMPOSER_DRAFT_MAX_CHARS,
  COMPOSER_DRAFTS_KEY,
  createDraftAutosave,
  deleteComposerDraft,
  type DraftStorage,
  projectDraftKeys,
  parseComposerDrafts,
  readComposerDraft,
  saveComposerDraft,
  upsertDraftEntry,
} from "../../../src/components/home/composerDrafts.ts";

const text = (value: string) => ({ text: value, images: [], embeds: [] });
const SHOT = { id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 2048, at: 4 };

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
    saveComposerDraft("thread:a", text("hello"), storage);
    saveComposerDraft("agent:b", text("world"), storage);
    expect(readComposerDraft("thread:a", storage)?.text).toBe("hello");
    expect(readComposerDraft("agent:b", storage)?.text).toBe("world");
    expect(readComposerDraft("home", storage)).toBeNull();
  });

  test("empty or whitespace drafts remove the key", () => {
    const { storage, data } = memoryStorage();
    saveComposerDraft("home", text("draft"), storage);
    saveComposerDraft("home", text("   \n"), storage);
    expect(readComposerDraft("home", storage)).toBeNull();
    saveComposerDraft("thread:a", text("keep"), storage);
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
      saveComposerDraft(`thread:${i}`, text(`draft ${i}`), storage);
    }
    expect(readComposerDraft("thread:0", storage)).toBeNull();
    expect(readComposerDraft("thread:1", storage)?.text).toBe("draft 1");
    expect(readComposerDraft(`thread:${COMPOSER_DRAFT_LIMIT}`, storage)?.text).toBe(
      `draft ${COMPOSER_DRAFT_LIMIT}`,
    );
  });

  test("re-saving a key moves it to most recent", () => {
    const entries = upsertDraftEntry(
      upsertDraftEntry(upsertDraftEntry([], "a", text("1")), "b", text("2")),
      "a",
      text("3"),
    );
    expect(entries).toEqual([
      { key: "b", text: "2" },
      { key: "a", text: "3" },
    ]);
  });

  test("caps draft length", () => {
    const { storage, data } = memoryStorage();
    saveComposerDraft("home", text("x".repeat(COMPOSER_DRAFT_MAX_CHARS + 100)), storage);
    const stored = parseComposerDrafts(data.get(COMPOSER_DRAFTS_KEY) ?? null);
    expect(stored[0]?.text.length).toBe(COMPOSER_DRAFT_MAX_CHARS);
  });

  test("ignores malformed stored data", () => {
    expect(parseComposerDrafts("not json")).toEqual([]);
    expect(parseComposerDrafts(JSON.stringify({ key: "a" }))).toEqual([]);
    expect(parseComposerDrafts(JSON.stringify([{ key: "a", text: 1 }]))).toEqual([]);
    const { storage } = memoryStorage({ [COMPOSER_DRAFTS_KEY]: "{" });
    expect(readComposerDraft("home", storage)).toBeNull();
    saveComposerDraft("home", text("fresh"), storage);
    expect(readComposerDraft("home", storage)?.text).toBe("fresh");
  });

  test("degrades gracefully when storage throws or is unavailable", () => {
    expect(readComposerDraft("home", throwingStorage)).toBeNull();
    expect(() => saveComposerDraft("home", text("text"), throwingStorage)).not.toThrow();
    expect(() => deleteComposerDraft("home", throwingStorage)).not.toThrow();
    expect(readComposerDraft("home", null)).toBeNull();
    expect(() => saveComposerDraft("home", text("text"), null)).not.toThrow();
  });

  test("keeps image chips with their place in the text", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:a", { text: "see  here", images: [SHOT], embeds: [] }, storage);
    expect(readComposerDraft("thread:a", storage)).toEqual({
      text: "see  here",
      images: [SHOT],
      embeds: [],
    });
  });

  test("lists the thread and bot drafts a project owns", () => {
    const owners = {
      threads: [
        { id: "t1", projectId: "p1" },
        { id: "t2", projectId: "p2" },
      ],
      agents: [{ id: "a1", projectId: "p1" }],
    };
    expect(projectDraftKeys("p1", owners)).toEqual(["thread:t1", "agent:a1"]);
  });

  test("keeps a draft that holds only an image", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:a", { text: " ", images: [{ ...SHOT, at: 0 }], embeds: [] }, storage);
    expect(readComposerDraft("thread:a", storage)?.images).toEqual([{ ...SHOT, at: 0 }]);
  });

  test("loads drafts saved before images were kept", () => {
    const { storage } = memoryStorage({
      [COMPOSER_DRAFTS_KEY]: JSON.stringify([{ key: "home", text: "older draft" }]),
    });
    expect(readComposerDraft("home", storage)).toEqual({
      text: "older draft",
      images: [],
      embeds: [],
    });
  });

  test("drops images placed past the length cap", () => {
    const { storage, data } = memoryStorage();
    const long = "x".repeat(COMPOSER_DRAFT_MAX_CHARS + 10);
    const images = [
      { ...SHOT, at: 1 },
      { ...SHOT, id: "late", at: long.length },
    ];
    saveComposerDraft("home", { text: long, images, embeds: [] }, storage);
    const stored = parseComposerDrafts(data.get(COMPOSER_DRAFTS_KEY) ?? null);
    expect(stored[0]?.images).toEqual([{ ...SHOT, at: 1 }]);
  });

  test("saves and clears a draft without re-parsing every stored draft", () => {
    const { storage } = memoryStorage();
    for (let i = 0; i < COMPOSER_DRAFT_LIMIT; i += 1) {
      saveComposerDraft(`thread:${i}`, text(`draft ${i}`), storage);
    }
    const parse = spyOn(JSON, "parse");
    const stringify = spyOn(JSON, "stringify");
    saveComposerDraft("thread:3", text("edited"), storage);
    deleteComposerDraft("thread:4", storage);
    const parseCalls = parse.mock.calls.length;
    const stringifyCalls = stringify.mock.calls.length;
    parse.mockRestore();
    stringify.mockRestore();
    expect(parseCalls).toBe(0);
    expect(stringifyCalls).toBeLessThanOrEqual(2);
    expect(readComposerDraft("thread:3", storage)?.text).toBe("edited");
    expect(readComposerDraft("thread:4", storage)).toBeNull();
    expect(readComposerDraft("thread:5", storage)?.text).toBe("draft 5");
  });

  test("reads drafts another tab wrote after this one cached them", () => {
    const { storage, data } = memoryStorage();
    saveComposerDraft("home", text("mine"), storage);
    data.set(COMPOSER_DRAFTS_KEY, JSON.stringify([{ key: "home", text: "theirs" }]));
    expect(readComposerDraft("home", storage)?.text).toBe("theirs");
  });

  test("reports a draft as saved only when storage accepted it", () => {
    expect(saveComposerDraft("home", text("text"), memoryStorage().storage)).toBe(true);
    expect(saveComposerDraft("home", text("text"), throwingStorage)).toBe(false);
    expect(saveComposerDraft("home", text("text"), null)).toBe(false);
  });
});

describe("createDraftAutosave", () => {
  test("persists a draft still waiting on its delay when the page is hidden", () => {
    const { storage } = memoryStorage();
    const page = new EventTarget();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page });
    autosave.queue(text("typed just before reload"));
    expect(readComposerDraft("thread:a", storage)).toBeNull();
    page.dispatchEvent(new Event("pagehide"));
    expect(readComposerDraft("thread:a", storage)?.text).toBe("typed just before reload");
    autosave.dispose();
  });

  test("does not bring back a sent draft on a later page hide", () => {
    const { storage } = memoryStorage();
    const page = new EventTarget();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page });
    autosave.queue(text("sent message"));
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
    autosave.queue(text("kept on unmount"));
    autosave.dispose();
    expect(readComposerDraft("thread:a", storage)?.text).toBe("kept on unmount");
    autosave.queue(text("after dispose"));
    page.dispatchEvent(new Event("pagehide"));
    expect(writes()).toBe(1);
    autosave.dispose();
  });

  test("saves at once, without waiting for the delay, when a chip changes", () => {
    const { storage } = memoryStorage();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page: null });
    autosave.queue(text("typed"));
    autosave.saveNow({ text: "typed ", images: [{ ...SHOT, at: 6 }], embeds: [] });
    expect(readComposerDraft("thread:a", storage)?.images).toEqual([{ ...SHOT, at: 6 }]);
    autosave.dispose();
  });

  test("serializes a lazy draft only when the save runs", () => {
    const { storage, writes } = memoryStorage();
    const autosave = createDraftAutosave({ key: "thread:a", storage, page: null });
    let reads = 0;
    autosave.queueLazy(() => {
      reads += 1;
      return text("typed lazily");
    });
    expect(reads).toBe(0);
    autosave.dispose();
    expect(reads).toBe(1);
    expect(readComposerDraft("thread:a", storage)?.text).toBe("typed lazily");

    const skipped = createDraftAutosave({ key: "thread:b", storage, page: null });
    skipped.queueLazy(() => null);
    const before = writes();
    skipped.dispose();
    expect(writes()).toBe(before);
    autosave.dispose();
  });

  test("persists a waiting draft when the desktop app is about to quit", () => {
    const { storage } = memoryStorage();
    const listeners = new Set<() => void>();
    const onQuit = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const autosave = createDraftAutosave({ key: "thread:a", storage, page: null, onQuit });
    autosave.queue(text("typed just before quit"));
    for (const listener of listeners) listener();
    expect(readComposerDraft("thread:a", storage)?.text).toBe("typed just before quit");
    autosave.dispose();
    expect(listeners.size).toBe(0);
  });

  test("persists a waiting draft when the page is hidden from view", () => {
    const { storage } = memoryStorage();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const autosave = createDraftAutosave({ key: "thread:a", storage, page: null, document: doc });
    autosave.queue(text("typed before switching away"));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(readComposerDraft("thread:a", storage)).toBeNull();
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(readComposerDraft("thread:a", storage)?.text).toBe("typed before switching away");
    autosave.dispose();
  });
});

describe("adoptComposerDraft", () => {
  test("moves a thread's unsent draft to the Bot that took the thread over", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:t1", { ...text("half-typed"), images: [SHOT] }, storage);

    const adopted = adoptComposerDraft("agent:a1", "thread:t1", storage);

    expect(adopted?.text).toBe("half-typed");
    expect(readComposerDraft("agent:a1", storage)).toEqual(adopted);
    expect(readComposerDraft("agent:a1", storage)?.images).toEqual([SHOT]);
    expect(readComposerDraft("thread:t1", storage)).toBeNull();
  });

  test("keeps a draft the Bot already has and leaves the thread's draft alone", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:t1", text("old"), storage);
    saveComposerDraft("agent:a1", text("newer"), storage);

    expect(adoptComposerDraft("agent:a1", "thread:t1", storage)?.text).toBe("newer");
    expect(readComposerDraft("thread:t1", storage)?.text).toBe("old");
  });

  test("renames the key in one write at the draft limit without evicting any other draft", () => {
    const { storage, writes } = memoryStorage();
    for (let i = 0; i < COMPOSER_DRAFT_LIMIT - 1; i += 1) {
      saveComposerDraft(`thread:other-${i}`, text(`keep ${i}`), storage);
    }
    saveComposerDraft("thread:t1", text("half-typed"), storage);
    const keysBefore = parseComposerDrafts(storage.getItem(COMPOSER_DRAFTS_KEY)).map((e) => e.key);
    expect(keysBefore).toHaveLength(COMPOSER_DRAFT_LIMIT);

    const writesBefore = writes();
    adoptComposerDraft("agent:a1", "thread:t1", storage);

    expect(writes() - writesBefore).toBe(1);
    const keysAfter = parseComposerDrafts(storage.getItem(COMPOSER_DRAFTS_KEY)).map((e) => e.key);
    expect(keysAfter).toHaveLength(COMPOSER_DRAFT_LIMIT);
    expect(keysAfter).not.toContain("thread:t1");
    expect(keysAfter).toContain("agent:a1");
    expect(keysAfter).toContain("thread:other-0");
    expect(readComposerDraft("agent:a1", storage)?.text).toBe("half-typed");
  });

  test("returns null when neither key holds a draft", () => {
    const { storage } = memoryStorage();

    expect(adoptComposerDraft("agent:a1", "thread:t1", storage)).toBeNull();
  });
});
