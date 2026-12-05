import { describe, expect, test } from "bun:test";
import {
  type DraftStorage,
  readComposerDraft,
  saveComposerDraft,
} from "@/components/home/composerDrafts.ts";
import { appendDictationToDraft } from "@/speech/voiceDraft.ts";

const memoryStorage = (): DraftStorage => {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
};

const fullStorage: DraftStorage = {
  getItem: () => null,
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
};

describe("appendDictationToDraft", () => {
  test("appends to the saved draft and reports success", () => {
    const storage = memoryStorage();
    expect(appendDictationToDraft("thread:a", "hello", storage)).toBe(true);
    expect(appendDictationToDraft("thread:a", "world", storage)).toBe(true);
    expect(readComposerDraft("thread:a", storage)?.text).toBe("hello world");
  });

  test("keeps the draft's images when dictation appends text", () => {
    const storage = memoryStorage();
    const image = { id: "shot", name: "shot.png", at: 4 };
    saveComposerDraft("thread:a", { text: "see ", images: [image], embeds: [] }, storage);

    appendDictationToDraft("thread:a", "this", storage);

    expect(readComposerDraft("thread:a", storage)).toEqual({
      text: "see this",
      images: [image],
      embeds: [],
    });
  });

  test("reports failure when storage refuses the write", () => {
    expect(appendDictationToDraft("thread:a", "hello", fullStorage)).toBe(false);
  });
});
