/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  COMPOSER_DRAFT_LIMIT,
  COMPOSER_DRAFT_MAX_CHARS,
  COMPOSER_DRAFTS_KEY,
  createDraftAutosave,
  deleteComposerDraft,
  type DraftStorage,
  deleteUnsavedImages,
  discardComposerDrafts,
  projectDraftKeys,
  parseComposerDrafts,
  readComposerDraft,
  saveComposerDraft,
  upsertDraftEntry,
} from "../../../src/components/home/composerDrafts.ts";

const text = (value: string) => ({ text: value, images: [] });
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
    const { storage } = memoryStorage();
    saveComposerDraft("home", text("x".repeat(COMPOSER_DRAFT_MAX_CHARS + 100)), storage);
    expect(readComposerDraft("home", storage)?.text.length).toBe(COMPOSER_DRAFT_MAX_CHARS);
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
    saveComposerDraft("thread:a", { text: "see  here", images: [SHOT] }, storage);
    expect(readComposerDraft("thread:a", storage)).toEqual({ text: "see  here", images: [SHOT] });
  });

  test("deletes only images no saved draft still holds", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:a", { text: "see  here", images: [SHOT] }, storage);
    const removed: string[] = [];

    deleteUnsavedImages(["shot", "gone"], async (id) => void removed.push(id), storage);

    expect(removed).toEqual(["gone"]);
  });

  test("discarding a removed thread's draft deletes the images only it held", () => {
    const { storage } = memoryStorage();
    const shared = { ...SHOT, id: "shared" };
    saveComposerDraft("thread:gone", { text: "see  and ", images: [SHOT, shared] }, storage);
    saveComposerDraft("home", { text: "also ", images: [shared] }, storage);
    const removed: string[] = [];

    discardComposerDrafts(["thread:gone"], async (id) => void removed.push(id), storage);

    expect(readComposerDraft("thread:gone", storage)).toBeNull();
    expect(removed).toEqual(["shot"]);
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
    saveComposerDraft("thread:a", { text: " ", images: [{ ...SHOT, at: 0 }] }, storage);
    expect(readComposerDraft("thread:a", storage)?.images).toEqual([{ ...SHOT, at: 0 }]);
  });

  test("loads drafts saved before images were kept", () => {
    const { storage } = memoryStorage({
      [COMPOSER_DRAFTS_KEY]: JSON.stringify([{ key: "home", text: "older draft" }]),
    });
    expect(readComposerDraft("home", storage)).toEqual({ text: "older draft", images: [] });
  });

  test("drops images placed past the length cap", () => {
    const { storage } = memoryStorage();
    const long = "x".repeat(COMPOSER_DRAFT_MAX_CHARS + 10);
    const images = [
      { ...SHOT, at: 1 },
      { ...SHOT, id: "late", at: long.length },
    ];
    saveComposerDraft("home", { text: long, images }, storage);
    expect(readComposerDraft("home", storage)?.images).toEqual([{ ...SHOT, at: 1 }]);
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
});
