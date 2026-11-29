import { describe, expect, test } from "bun:test";
import {
  clearComposerDraft,
  composerDraftStorageKey,
  type DraftStorage,
  MAX_COMPOSER_DRAFT_CHARS,
  readComposerDraft,
  writeComposerDraft,
} from "../../../src/components/home/composerDraftStorage.ts";
import type { ComposerSegment } from "../../../src/components/home/composerEmbeds.ts";
import { EVERY_EMBED_DRAFT, memoryStorage } from "./composerDraftFixtures.ts";

const KEY = "thread-1";
const STORAGE_KEY = composerDraftStorageKey(KEY);

describe("composer draft storage", () => {
  test("round-trips text and every embed kind under a per-thread key", () => {
    const { storage, items } = memoryStorage();
    expect(writeComposerDraft(storage, KEY, EVERY_EMBED_DRAFT)).toBe("saved");
    expect(items.has(STORAGE_KEY)).toBe(true);
    expect(readComposerDraft(storage, KEY)).toEqual(EVERY_EMBED_DRAFT);
    expect(readComposerDraft(storage, "thread-2")).toBeNull();
  });

  test("stores image previews as null so dead blob URLs never come back", () => {
    const { storage, items } = memoryStorage();
    const withBlob: ReadonlyArray<ComposerSegment> = [
      {
        kind: "embed",
        embed: {
          kind: "image",
          id: "i1",
          name: "shot.png",
          sizeBytes: 1,
          previewUrl: "blob:http://app/123",
          attachment: { id: "att-1", name: "shot.png" },
        },
      },
    ];
    writeComposerDraft(storage, KEY, withBlob);
    expect(items.get(STORAGE_KEY)).not.toContain("blob:");
    const restored = readComposerDraft(storage, KEY);
    const embed = restored?.[0]?.kind === "embed" ? restored[0].embed : null;
    expect(embed?.kind === "image" ? embed.previewUrl : "missing").toBeNull();
  });

  test("strips a blob preview from an entry written before the rule existed", () => {
    const raw = JSON.stringify({
      segments: [
        {
          kind: "embed",
          embed: {
            kind: "image",
            id: "i1",
            name: "a.png",
            sizeBytes: 1,
            previewUrl: "blob:http://app/1",
            attachment: { name: "a.png", id: "att" },
          },
        },
      ],
    });
    const { storage } = memoryStorage({ [STORAGE_KEY]: raw });
    expect(JSON.stringify(readComposerDraft(storage, KEY))).not.toContain("blob:");
  });

  test("drops and removes an entry that is not valid JSON", () => {
    const { storage, items } = memoryStorage({ [STORAGE_KEY]: "{not json" });
    expect(readComposerDraft(storage, KEY)).toBeNull();
    expect(items.has(STORAGE_KEY)).toBe(false);
  });

  test("drops and removes an entry that fails the schema", () => {
    const raw = JSON.stringify({
      segments: [{ kind: "embed", embed: { kind: "command", id: "c", command: "rm" } }],
    });
    const { storage, items } = memoryStorage({ [STORAGE_KEY]: raw });
    expect(readComposerDraft(storage, KEY)).toBeNull();
    expect(items.has(STORAGE_KEY)).toBe(false);
  });

  test("writing an empty or whitespace-only draft removes the entry", () => {
    const { storage, items } = memoryStorage();
    writeComposerDraft(storage, KEY, [{ kind: "text", text: "hello" }]);
    expect(writeComposerDraft(storage, KEY, [])).toBe("removed");
    expect(items.has(STORAGE_KEY)).toBe(false);
    writeComposerDraft(storage, KEY, [{ kind: "text", text: "hello" }]);
    expect(writeComposerDraft(storage, KEY, [{ kind: "text", text: "  \n " }])).toBe("removed");
    expect(items.has(STORAGE_KEY)).toBe(false);
  });

  test("clearing after send removes only that thread's entry", () => {
    const { storage, items } = memoryStorage();
    writeComposerDraft(storage, KEY, [{ kind: "text", text: "one" }]);
    writeComposerDraft(storage, "thread-2", [{ kind: "text", text: "two" }]);
    clearComposerDraft(storage, KEY);
    expect(items.has(STORAGE_KEY)).toBe(false);
    expect(readComposerDraft(storage, "thread-2")).toEqual([{ kind: "text", text: "two" }]);
  });

  test("a draft over the size bound is not saved and the stale entry is removed", () => {
    const { storage, items } = memoryStorage();
    writeComposerDraft(storage, KEY, [{ kind: "text", text: "small" }]);
    const huge = [{ kind: "text", text: "x".repeat(MAX_COMPOSER_DRAFT_CHARS) }] as const;
    expect(writeComposerDraft(storage, KEY, huge)).toBe("too-large");
    expect(items.has(STORAGE_KEY)).toBe(false);
  });

  test("a storage quota error removes the stale entry instead of throwing", () => {
    const { storage, items } = memoryStorage({ [STORAGE_KEY]: "stale" });
    const full: DraftStorage = {
      ...storage,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(writeComposerDraft(full, KEY, [{ kind: "text", text: "hi" }])).toBe("failed");
    expect(items.has(STORAGE_KEY)).toBe(false);
  });
});
