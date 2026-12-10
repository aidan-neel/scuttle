import { describe, expect, test } from "bun:test";
import { createScuttleApiClient } from "@scuttle/client-runtime";
import type { ThreadAttachment } from "@scuttle/contracts";
import { UNDO_COMMAND } from "lexical";
import { act } from "react";
import {
  type ComposerSegment,
  createContextEmbed,
  createPlanEmbed,
  createSkillEmbed,
  createSnippetEmbed,
} from "../../../src/components/home/composerEmbeds.ts";
import { serializeComposerSegments } from "../../../src/components/home/composerSerialize.ts";
import { COMPOSER_DRAFT_EMBED_BUDGET } from "../../../src/components/home/composerDraftEmbeds.ts";
import {
  drainImageDiscards,
  PENDING_IMAGE_DISCARDS_KEY,
} from "../../../src/components/home/composerImageDiscards.ts";
import { DRAFTS_KEY, setupComposerHarness } from "../../support/composerHarness.tsx";

const SHOT = {
  id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  kind: "image",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
} as const satisfies ThreadAttachment;
const LOG = Array.from({ length: 18 }, (_, line) => `log line ${line + 1}`).join("\n");
const SKILL = {
  id: "deslop",
  command: "/deslop",
  name: "deslop",
  description: "Strip slop from a diff",
  path: "skills/deslop",
  source: "vendored",
  hidden: false,
} as const;

const {
  deleted,
  settle,
  mountComposer,
  unmount,
  readChips,
  readSegments,
  typeAtEnd,
  insertEmbedsAtEnd,
  backspaceChip,
  send,
  stopServer,
  savedDrafts,
} = setupComposerHarness();

const comparable = (segments: ReadonlyArray<ComposerSegment>) =>
  segments.map((segment) =>
    segment.kind === "embed" && segment.embed.kind === "image"
      ? { ...segment, embed: { ...segment.embed, previewUrl: null } }
      : segment,
  );

const waitPastAutosave = () => act(async () => new Promise((resolve) => setTimeout(resolve, 350)));

describe("composer draft chips", () => {
  test("a mixed draft keeps every chip across a thread switch and a relaunch", async () => {
    const first = await mountComposer("thread:mixed");
    await act(async () => first.composer.setDraft("Fix this", [SHOT]));
    await insertEmbedsAtEnd(first.editor, [
      createPlanEmbed(),
      createSnippetEmbed(LOG, 1),
      createContextEmbed({
        target: "file",
        ref: "README.md",
        label: "README.md",
        path: "README.md",
      }),
      createSkillEmbed(SKILL),
    ]);
    await typeAtEnd(first.editor, "keep me");
    const before = comparable(readChips(first.editor));
    expect(before.filter((segment) => segment.kind === "embed")).toHaveLength(5);

    await first.switchTo("thread:other");
    await settle();
    expect(readChips(first.editor)).toEqual([]);
    await first.switchTo("thread:mixed");
    await settle();
    expect(comparable(readChips(first.editor))).toEqual(before);

    await unmount();
    const second = await mountComposer("thread:mixed");
    expect(comparable(readChips(second.editor))).toEqual(before);

    await send(second.container);
    const expected = serializeComposerSegments(before);
    if (expected === null) throw new Error("The mixed draft should serialize to a message.");
    expect(second.submitted).toEqual([expected]);
  });

  test("a chip too large to store still survives a thread switch in the same session", async () => {
    const huge = createSnippetEmbed("x".repeat(COMPOSER_DRAFT_EMBED_BUDGET + 20_000), 1);
    const mention = createContextEmbed({
      target: "file",
      ref: "a.md",
      label: "a.md",
      path: "a.md",
    });
    const { editor, switchTo } = await mountComposer("thread:huge");
    await insertEmbedsAtEnd(editor, [huge, mention]);
    await typeAtEnd(editor, "see log");

    await switchTo("thread:other");
    await switchTo("thread:huge");
    await settle();

    expect(readChips(editor)).toEqual([
      { kind: "embed", embed: huge },
      { kind: "text", text: " " },
      { kind: "embed", embed: mention },
      { kind: "text", text: " see log" },
    ]);
    expect(savedDrafts()).toEqual([
      {
        key: "thread:huge",
        text: "  see log",
        embeds: [{ at: 1, imagesBefore: 0, embed: mention }],
      },
    ]);
  });

  test("a restored /plan chip switches the composer to plan mode", async () => {
    const modes: string[] = [];
    const { editor, switchTo } = await mountComposer("thread:plan", {
      onInteractionModeChange: (mode) => modes.push(mode),
    });
    await insertEmbedsAtEnd(editor, [createPlanEmbed()]);

    await switchTo("thread:other");
    await switchTo("thread:plan");
    await settle();

    expect(readSegments(editor)).toEqual(["[command]", " "]);
    expect(modes).toEqual(["plan", "plan"]);
  });

  test("removing an image chip saves at once, so a quit right after still deletes the upload", async () => {
    const { editor, composer } = await mountComposer("thread:quit");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await waitPastAutosave();

    await backspaceChip(editor, "shot.png");
    const atQuit = {
      drafts: localStorage.getItem(DRAFTS_KEY) ?? "[]",
      pending: localStorage.getItem(PENDING_IMAGE_DISCARDS_KEY) ?? "[]",
    };
    expect(JSON.parse(atQuit.drafts)).toEqual([{ key: "thread:quit", text: "Look " }]);
    expect(JSON.parse(atQuit.pending)).toEqual([SHOT.id]);

    stopServer(true);
    await unmount();
    stopServer(false);
    localStorage.setItem(DRAFTS_KEY, atQuit.drafts);
    localStorage.setItem(PENDING_IMAGE_DISCARDS_KEY, atQuit.pending);
    drainImageDiscards(createScuttleApiClient().deleteAttachment);
    await settle();

    expect(deleted).toEqual([SHOT.id]);
    const relaunched = await mountComposer("thread:quit");
    expect(readSegments(relaunched.editor)).toEqual(["Look "]);
  });

  test("an undone chip removal is saved at once too", async () => {
    const { editor, composer } = await mountComposer("thread:undo");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await waitPastAutosave();
    await backspaceChip(editor, "shot.png");
    expect(savedDrafts()).toEqual([{ key: "thread:undo", text: "Look " }]);

    await act(async () => {
      editor.dispatchCommand(UNDO_COMMAND, undefined);
    });

    expect(savedDrafts()).toEqual([
      {
        key: "thread:undo",
        text: "Look ",
        images: [{ id: SHOT.id, name: SHOT.name, mimeType: SHOT.mimeType, sizeBytes: 2048, at: 4 }],
      },
    ]);
  });

  test("typing is saved when the page is hidden, with no pagehide", async () => {
    const { editor } = await mountComposer("thread:hidden");
    await typeAtEnd(editor, "typed right before quit");

    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }

    expect(savedDrafts()).toEqual([{ key: "thread:hidden", text: "typed right before quit" }]);
  });
});
