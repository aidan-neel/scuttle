/// <reference types="bun" />
import { afterEach, describe, expect, test } from "bun:test";
import { createScuttleApiClient } from "@scuttle/client-runtime";
import {
  type DraftStorage,
  readComposerDraft,
  saveComposerDraft,
} from "../../../src/components/home/composerDrafts.ts";
import {
  deleteUnsavedImages,
  discardComposerDrafts,
  drainImageDiscards,
  PENDING_IMAGE_DISCARD_LIMIT,
  PENDING_IMAGE_DISCARDS_KEY,
} from "../../../src/components/home/composerImageDiscards.ts";

const SHOT = { id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 2048, at: 4 };

const memoryStorage = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  const storage: DraftStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
  const pending = (): unknown => JSON.parse(data.get(PENDING_IMAGE_DISCARDS_KEY) ?? "[]");

  return { storage, pending };
};

const recordRemovals = () => {
  const removed: string[] = [];

  return { removed, remove: async (id: string) => void removed.push(id) };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const serverAnswers = (answer: (id: string) => Response | Error) => {
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const reply = answer(decodeURIComponent(String(input).split("/api/attachments/")[1] ?? ""));
      if (reply instanceof Error) throw reply;

      return reply;
    },
    { preconnect: realFetch.preconnect },
  );
};

describe("composerImageDiscards", () => {
  test("deletes only images no saved draft still holds", () => {
    const { storage } = memoryStorage();
    saveComposerDraft("thread:a", { text: "see  here", images: [SHOT], embeds: [] }, storage);
    const { removed, remove } = recordRemovals();

    deleteUnsavedImages(["shot", "gone"], remove, storage);

    expect(removed).toEqual(["gone"]);
  });

  test("discarding a removed thread's draft deletes the images only it held", () => {
    const { storage } = memoryStorage();
    const shared = { ...SHOT, id: "shared" };
    saveComposerDraft(
      "thread:gone",
      { text: "see  and ", images: [SHOT, shared], embeds: [] },
      storage,
    );
    saveComposerDraft("home", { text: "also ", images: [shared], embeds: [] }, storage);
    const { removed, remove } = recordRemovals();

    discardComposerDrafts(["thread:gone"], remove, storage);

    expect(readComposerDraft("thread:gone", storage)).toBeNull();
    expect(removed).toEqual(["shot"]);
  });

  test("a delete the server answered takes the id off the queue, and one it never got keeps it", async () => {
    const { storage, pending } = memoryStorage();
    const answers: Record<string, Response | Error> = {
      deleted: new Response(null, { status: 204 }),
      missing: Response.json({ error: "Attachment not found." }, { status: 404 }),
      "in-use": Response.json({ error: "Attachment is in use." }, { status: 409 }),
      broken: Response.json({ error: "Disk failure." }, { status: 500 }),
      offline: new TypeError("Failed to fetch"),
    };
    serverAnswers((id) => answers[id] ?? new Error(`Unexpected delete of ${id}.`));

    deleteUnsavedImages(Object.keys(answers), createScuttleApiClient().deleteAttachment, storage);
    expect(pending()).toEqual(Object.keys(answers));
    await flush();

    expect(pending()).toEqual(["broken", "offline"]);
  });

  test("a project's discarded drafts stay queued until the server confirms the delete", async () => {
    const { storage, pending } = memoryStorage();
    saveComposerDraft("thread:t1", { text: "see  here", images: [SHOT], embeds: [] }, storage);
    serverAnswers(() => new TypeError("Failed to fetch"));

    discardComposerDrafts(["thread:t1"], createScuttleApiClient().deleteAttachment, storage);
    await flush();
    expect(pending()).toEqual(["shot"]);

    const { removed, remove } = recordRemovals();
    drainImageDiscards(remove, storage);
    await flush();
    expect(removed).toEqual(["shot"]);
    expect(pending()).toEqual([]);
  });

  test("keeps the newest ids past the cap and reads a corrupt queue as empty", () => {
    const { storage, pending } = memoryStorage({ [PENDING_IMAGE_DISCARDS_KEY]: "{" });
    const ids = Array.from({ length: PENDING_IMAGE_DISCARD_LIMIT + 5 }, (_, i) => `id-${i}`);

    deleteUnsavedImages(ids, () => new Promise<void>(() => undefined), storage);

    expect(pending()).toEqual(ids.slice(5));
  });
});
