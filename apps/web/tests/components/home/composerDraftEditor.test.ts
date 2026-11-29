import { describe, expect, test } from "bun:test";
import { $getRoot, createEditor, HISTORY_MERGE_TAG } from "lexical";
import {
  COMPOSER_DRAFT_RESTORE_TAG,
  persistComposerDraft,
  restoreComposerDraft,
} from "../../../src/components/home/ComposerDraftPlugin.tsx";
import { ComposerEmbedNode } from "../../../src/components/home/ComposerEmbedNode.tsx";
import {
  $clearComposer,
  $readSnapshot,
  $setComposerPlainText,
  $setComposerSegments,
  COMPOSER_SUBMIT_CLEAR_TAG,
} from "../../../src/components/home/ComposerLexicalPlugins.tsx";
import {
  composerDraftStorageKey,
  writeComposerDraft,
} from "../../../src/components/home/composerDraftStorage.ts";
import type { ComposerSegment } from "../../../src/components/home/composerEmbeds.ts";
import { EVERY_EMBED_DRAFT, memoryStorage } from "./composerDraftFixtures.ts";

const KEY = "thread-1";
const STORAGE_KEY = composerDraftStorageKey(KEY);

const makeEditor = () =>
  createEditor({
    namespace: "composer-draft-test",
    nodes: [ComposerEmbedNode],
    onError: (error) => {
      throw error;
    },
  });

type Editor = ReturnType<typeof makeEditor>;

const segmentsOf = (editor: Editor) => editor.getEditorState().read($readSnapshot).segments;

const setSegments = (editor: Editor, segments: ReadonlyArray<ComposerSegment>) =>
  editor.update(() => $setComposerSegments(segments), { discrete: true });

const typeText = (editor: Editor, text: string) =>
  editor.update(() => $setComposerPlainText(text), { discrete: true });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("$setComposerSegments", () => {
  test("rebuilds multi-line text and every embed kind exactly", () => {
    const editor = makeEditor();
    setSegments(editor, EVERY_EMBED_DRAFT);
    expect(segmentsOf(editor)).toEqual(EVERY_EMBED_DRAFT);
  });

  test("restoring the read-back segments again is idempotent", () => {
    const editor = makeEditor();
    setSegments(editor, EVERY_EMBED_DRAFT);
    setSegments(editor, segmentsOf(editor));
    expect(segmentsOf(editor)).toEqual(EVERY_EMBED_DRAFT);
  });

  test("keeps adjacent embeds adjacent without inserting spaces", () => {
    const editor = makeEditor();
    const [first, , second] = EVERY_EMBED_DRAFT.filter((s) => s.kind === "embed");
    if (first === undefined || second === undefined) throw new Error("fixture needs embeds");
    setSegments(editor, [first, second]);
    expect(segmentsOf(editor)).toEqual([first, second]);
  });

  test("places the caret at the end of the restored draft", () => {
    const editor = makeEditor();
    setSegments(editor, [{ kind: "text", text: "line one\nline two" }]);
    const caret = editor.getEditorState().read(() => $readSnapshot().caret);
    expect(caret?.text).toBe("line two");
    expect(caret?.offset).toBe("line two".length);
  });
});

describe("composer draft persistence", () => {
  test("restore loads the stored draft with history-merge and restore tags", async () => {
    const { storage } = memoryStorage();
    writeComposerDraft(storage, KEY, EVERY_EMBED_DRAFT);
    const editor = makeEditor();
    const seen: Array<ReadonlySet<string>> = [];
    editor.registerUpdateListener(({ tags }) => seen.push(tags));
    expect(restoreComposerDraft(editor, storage, KEY, true)).toEqual(EVERY_EMBED_DRAFT);
    await settle();
    expect(segmentsOf(editor)).toEqual(EVERY_EMBED_DRAFT);
    expect(seen.at(-1)?.has(COMPOSER_DRAFT_RESTORE_TAG)).toBe(true);
    expect(seen.at(-1)?.has(HISTORY_MERGE_TAG)).toBe(true);
  });

  test("restore drops the plan chip when the thread is not in plan mode", async () => {
    const { storage } = memoryStorage();
    writeComposerDraft(storage, KEY, EVERY_EMBED_DRAFT);
    const editor = makeEditor();
    const withoutPlan = EVERY_EMBED_DRAFT.filter(
      (segment) => segment.kind !== "embed" || segment.embed.kind !== "command",
    );
    expect(withoutPlan.length).toBeLessThan(EVERY_EMBED_DRAFT.length);
    expect(restoreComposerDraft(editor, storage, KEY, false)).toEqual(withoutPlan);
    await settle();
    expect(segmentsOf(editor)).toEqual(withoutPlan);
  });

  test("restoring a key with no draft clears content left from another key", async () => {
    const { storage } = memoryStorage();
    const editor = makeEditor();
    typeText(editor, "draft for another thread");
    expect(restoreComposerDraft(editor, storage, KEY, true)).toBeNull();
    await settle();
    expect(segmentsOf(editor)).toEqual([]);
  });

  test("a restore never marks the draft dirty, so disposing keeps the entry", async () => {
    const { storage, items } = memoryStorage();
    writeComposerDraft(storage, KEY, [{ kind: "text", text: "keep me" }]);
    const editor = makeEditor();
    const persistence = persistComposerDraft(editor, storage, KEY, 60_000);
    restoreComposerDraft(editor, storage, KEY, true);
    await settle();
    editor.update(() => $getRoot().selectStart(), { discrete: true });
    persistence.dispose();
    expect(items.get(STORAGE_KEY)).toContain("keep me");
  });

  test("disposing before a queued restore commits keeps the stored draft", async () => {
    const { storage, items } = memoryStorage();
    writeComposerDraft(storage, KEY, [{ kind: "text", text: "strict mode" }]);
    const editor = makeEditor();
    restoreComposerDraft(editor, storage, KEY, true);
    persistComposerDraft(editor, storage, KEY, 60_000).dispose();
    const persistence = persistComposerDraft(editor, storage, KEY, 60_000);
    restoreComposerDraft(editor, storage, KEY, true);
    await settle();
    persistence.dispose();
    expect(items.get(STORAGE_KEY)).toContain("strict mode");
    expect(segmentsOf(editor)).toEqual([{ kind: "text", text: "strict mode" }]);
  });

  test("an edit is written after the debounce delay", async () => {
    const { storage, items } = memoryStorage();
    const editor = makeEditor();
    const persistence = persistComposerDraft(editor, storage, KEY, 0);
    typeText(editor, "hello");
    expect(items.has(STORAGE_KEY)).toBe(false);
    await settle();
    expect(items.get(STORAGE_KEY)).toContain("hello");
    persistence.dispose();
  });

  test("dispose flushes a pending edit immediately", () => {
    const { storage, items } = memoryStorage();
    const editor = makeEditor();
    const persistence = persistComposerDraft(editor, storage, KEY, 60_000);
    typeText(editor, "switching threads");
    persistence.dispose();
    expect(items.get(STORAGE_KEY)).toContain("switching threads");
  });

  test("the submit clear removes the entry at once and cancels the pending write", async () => {
    const { storage, items } = memoryStorage();
    const editor = makeEditor();
    const persistence = persistComposerDraft(editor, storage, KEY, 0);
    typeText(editor, "send me");
    persistence.flush();
    expect(items.has(STORAGE_KEY)).toBe(true);
    typeText(editor, "send me now");
    editor.update(() => $clearComposer(), { discrete: true, tag: COMPOSER_SUBMIT_CLEAR_TAG });
    expect(items.has(STORAGE_KEY)).toBe(false);
    await settle();
    expect(items.has(STORAGE_KEY)).toBe(false);
    persistence.dispose();
  });

  test("emptying the editor removes the entry", () => {
    const { storage, items } = memoryStorage();
    const editor = makeEditor();
    const persistence = persistComposerDraft(editor, storage, KEY, 60_000);
    typeText(editor, "temporary");
    persistence.flush();
    typeText(editor, "");
    persistence.flush();
    expect(items.has(STORAGE_KEY)).toBe(false);
    persistence.dispose();
  });
});
