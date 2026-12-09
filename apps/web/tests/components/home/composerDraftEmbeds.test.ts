/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  COMPOSER_DRAFT_EMBED_BUDGET,
  lastSnippetIndex,
  orderDraftChips,
  type DraftEmbed,
} from "../../../src/components/home/composerDraftEmbeds.ts";
import {
  createPlanEmbed,
  createSnippetEmbed,
} from "../../../src/components/home/composerEmbeds.ts";
import {
  COMPOSER_DRAFT_LIMIT,
  COMPOSER_DRAFTS_KEY,
  type DraftStorage,
  listDraftImageIds,
  readComposerDraft,
  saveComposerDraft,
} from "../../../src/components/home/composerDrafts.ts";

const SHOT = { id: "shot", name: "shot.png", mimeType: "image/png", sizeBytes: 2048, at: 4 };

const snippet = (id: string, content: string, at: number, imagesBefore = 0): DraftEmbed => ({
  at,
  imagesBefore,
  embed: { kind: "snippet", id, label: `Pasted text ${id}`, content, lineCount: 1 },
});

const MENTION: DraftEmbed = {
  at: 9,
  imagesBefore: 1,
  embed: {
    kind: "context",
    id: "m1",
    target: "file",
    key: "file:README.md",
    label: "README.md",
    path: "README.md",
    token: "[README.md](README.md)",
  },
};

const SKILL: DraftEmbed = {
  at: 0,
  imagesBefore: 0,
  embed: {
    kind: "skill",
    id: "s1",
    skillId: "deslop",
    command: "/deslop",
    name: "deslop",
    description: "Strip slop",
  },
};

const PLAN: DraftEmbed = {
  at: 0,
  imagesBefore: 0,
  embed: { kind: "command", id: "c1", command: "plan", label: "/plan" },
};

const FILE: DraftEmbed = {
  at: 12,
  imagesBefore: 1,
  embed: {
    kind: "file",
    id: "f1",
    name: "notes.md",
    mimeType: "text/markdown",
    sizeBytes: 5,
    attachment: { name: "notes.md", content: "notes", mimeType: "text/markdown" },
  },
};

const memoryStorage = (initial: Record<string, string> = {}, quotaChars = Infinity) => {
  const data = new Map(Object.entries(initial));
  const storage: DraftStorage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > quotaChars) throw new DOMException("full", "QuotaExceededError");
      data.set(key, value);
    },
  };

  return { storage, data };
};

const relaunched = (data: Map<string, string>) => memoryStorage(Object.fromEntries(data)).storage;

describe("saved draft chips", () => {
  test("round-trips snippet, mention, file, skill and command chips with the images", () => {
    const { storage } = memoryStorage();
    const draft = {
      text: "Fix this  and  then ",
      images: [SHOT],
      embeds: [PLAN, SKILL, snippet("p1", "line\n".repeat(18), 4), MENTION, FILE],
    };

    saveComposerDraft("home", draft, storage);

    expect(readComposerDraft("home", storage)).toEqual(draft);
  });

  test("keeps a draft that holds only a snippet chip", () => {
    const { storage } = memoryStorage();
    const draft = { text: " ", images: [], embeds: [snippet("p1", "log", 0)] };

    saveComposerDraft("home", draft, storage);

    expect(readComposerDraft("home", storage)).toEqual(draft);
  });

  test("loads drafts saved before chips other than images were kept", () => {
    const { storage } = memoryStorage({
      [COMPOSER_DRAFTS_KEY]: JSON.stringify([{ key: "home", text: "see  here", images: [SHOT] }]),
    });

    expect(readComposerDraft("home", storage)).toEqual({
      text: "see  here",
      images: [SHOT],
      embeds: [],
    });
  });

  test("one unreadable draft does not cost the others", () => {
    const { storage } = memoryStorage({
      [COMPOSER_DRAFTS_KEY]: JSON.stringify([
        { key: "thread:a", text: "kept" },
        {
          key: "thread:b",
          text: "bad",
          embeds: [{ at: 0, imagesBefore: 0, embed: { kind: "x" } }],
        },
      ]),
    });

    saveComposerDraft("thread:c", { text: "new", images: [], embeds: [] }, storage);

    expect(readComposerDraft("thread:a", storage)?.text).toBe("kept");
    expect(readComposerDraft("thread:b", storage)).toBeNull();
    expect(readComposerDraft("thread:c", storage)?.text).toBe("new");
  });

  test("drops chips placed past the length cap", () => {
    const { storage, data } = memoryStorage();

    saveComposerDraft(
      "home",
      { text: "ab", images: [], embeds: [snippet("late", "x", 3)] },
      storage,
    );

    expect(readComposerDraft("home", relaunched(data))?.embeds).toEqual([]);
  });

  test("leaves out chip content past the per-draft budget instead of cutting it short", () => {
    const { storage, data } = memoryStorage();
    const half = "x".repeat(COMPOSER_DRAFT_EMBED_BUDGET / 2);
    const fits = [snippet("a", half, 0), snippet("b", half, 0)];
    const over = snippet("c", "y", 0);

    const draft = { text: "Fix this  and  then ", images: [], embeds: [...fits, over, MENTION] };

    saveComposerDraft("home", draft, storage);

    expect(readComposerDraft("home", storage)).toEqual(draft);
    expect(readComposerDraft("home", relaunched(data))?.embeds).toEqual([...fits, MENTION]);
  });

  test("keeps the whole draft for the session only while storage still holds what it wrote", () => {
    const { storage, data } = memoryStorage();
    const draft = { text: " ", images: [], embeds: [snippet("p1", "log", 0)] };
    saveComposerDraft("home", draft, storage);

    data.delete(COMPOSER_DRAFTS_KEY);

    expect(readComposerDraft("home", storage)).toBeNull();
  });

  test("evicts the oldest drafts when storage is full", () => {
    const { storage } = memoryStorage({}, 300);
    saveComposerDraft("thread:old", { text: "o".repeat(120), images: [], embeds: [] }, storage);

    const saved = saveComposerDraft(
      "thread:new",
      { text: "n".repeat(120), images: [], embeds: [] },
      storage,
    );

    expect(saved).toBe(true);
    expect(readComposerDraft("thread:old", storage)).toBeNull();
    expect(readComposerDraft("thread:new", storage)?.text).toBe("n".repeat(120));
  });

  test("sheds the older half of the drafts per attempt instead of one draft per attempt", () => {
    const { storage, data } = memoryStorage();
    for (let i = 0; i < COMPOSER_DRAFT_LIMIT - 1; i += 1) {
      saveComposerDraft(`thread:${i}`, { text: `draft ${i}`, images: [], embeds: [] }, storage);
    }
    let attempts = 0;
    const full: DraftStorage = {
      getItem: storage.getItem,
      setItem: (key, value) => {
        attempts += 1;
        if (value.length > 200) throw new DOMException("full", "QuotaExceededError");
        data.set(key, value);
      },
    };

    const saved = saveComposerDraft("thread:new", { text: "new", images: [], embeds: [] }, full);

    expect(saved).toBe(true);
    expect(attempts).toBeLessThanOrEqual(7);
    expect(readComposerDraft("thread:new", full)?.text).toBe("new");
    expect(readComposerDraft("thread:0", full)).toBeNull();
  });

  test("falls back to text and images when the chips alone overflow storage", () => {
    const { storage, data } = memoryStorage({}, 400);
    const big = snippet("p1", "x".repeat(1000), 0);

    const saved = saveComposerDraft(
      "home",
      { text: "keep", images: [SHOT], embeds: [big] },
      storage,
    );

    expect(saved).toBe(true);
    expect(readComposerDraft("home", storage)?.embeds).toEqual([big]);
    expect(readComposerDraft("home", relaunched(data))).toEqual({
      text: "keep",
      images: [SHOT],
      embeds: [],
    });
  });

  test("a draft that cannot be written never leaves its stale version behind", () => {
    const { storage } = memoryStorage({}, 200);
    saveComposerDraft("home", { text: "old", images: [SHOT], embeds: [] }, storage);

    const saved = saveComposerDraft(
      "home",
      { text: "x".repeat(500), images: [], embeds: [] },
      storage,
    );

    expect(saved).toBe(false);
    expect(listDraftImageIds(storage).has(SHOT.id)).toBe(false);
    expect(readComposerDraft("home", storage)?.text).toBe("x".repeat(500));
  });
});

describe("lastSnippetIndex", () => {
  test("continues numbering after the highest restored snippet", () => {
    const placed = [createSnippetEmbed("a", 3), createSnippetEmbed("b", 1), createPlanEmbed()].map(
      (embed) => ({ embed }),
    );

    expect(lastSnippetIndex(placed)).toBe(3);
  });
});

describe("orderDraftChips", () => {
  test("puts chips back in the order they were saved, even at the same offset", () => {
    const logo = { ...SHOT, id: "logo", at: 4 };
    const order = orderDraftChips(
      [SHOT, logo],
      [snippet("before", "x", 4, 0), snippet("between", "x", 4, 1), snippet("after", "x", 4, 2)],
    );

    expect(
      order.map((chip) => (chip.kind === "image" ? chip.image.id : chip.embed.embed.id)),
    ).toEqual(["before", "shot", "between", "logo", "after"]);
  });
});
