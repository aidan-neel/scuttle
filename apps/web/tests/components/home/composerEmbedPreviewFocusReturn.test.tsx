import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
} from "lexical";
import { act, useLayoutEffect, useRef, useState } from "react";
import type { Root } from "react-dom/client";
import type { PreviewableEmbed } from "../../../src/components/home/ComposerEmbedPreviewDialog.tsx";
import type { EditorSnapshot } from "../../../src/components/home/ComposerLexicalPlugins.tsx";
import { createSnippetEmbed } from "../../../src/components/home/composerEmbeds.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { modelWebKitFocus } from "../../support/webKitFocus.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type DialogModule = typeof import("../../../src/components/home/ComposerEmbedPreviewDialog.tsx");
type NodeModule = typeof import("../../../src/components/home/ComposerEmbedNode.tsx");
type PluginsModule = typeof import("../../../src/components/home/ComposerLexicalPlugins.tsx");

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let motion: MotionModule;
let dialog: DialogModule;
let embedNode: NodeModule;
let plugins: PluginsModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  dialog = await import("../../../src/components/home/ComposerEmbedPreviewDialog.tsx");
  embedNode = await import("../../../src/components/home/ComposerEmbedNode.tsx");
  plugins = await import("../../../src/components/home/ComposerLexicalPlugins.tsx");
});

// Lexical loaded before this DOM existed, so it cannot read the DOM selection here, and an update
// outside an event it knows drops its own selection. A browser whose DOM selection has left the
// editor (macOS WebKit drops it when the preview takes focus) keeps Lexical's selection, as Lexical
// does here while `window.event` is one that never moves the caret.
beforeEach(() => {
  Object.defineProperty(window, "event", { value: new Event("focus"), configurable: true });
});

afterEach(async () => {
  Reflect.deleteProperty(window, "event");
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const IMAGE: PreviewableEmbed = {
  kind: "image",
  id: "shot",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 212_000,
  previewUrl: "blob:shot",
  attachment: { name: "shot.png", mimeType: "image/png" },
};

const SNIPPET = createSnippetEmbed("one\ntwo", 1);
const editorRef: { current: LexicalEditor | null } = { current: null };

// Mirrors the composer: the chip opens the preview, and Remove and Move to input edit through
// `editor.update` then `editor.focus()` before the dialog closes.
function Composer() {
  const { ComposerEmbedPreviewDialog } = dialog;
  const { EmbedTokenContext } = embedNode;
  const { $removeEmbedNode, $replaceEmbedWithText, COMPOSER_EDITOR_CONFIG, ComposerEditorPlugin } =
    plugins;
  const [snapshot, setSnapshot] = useState<EditorSnapshot>(plugins.EMPTY_SNAPSHOT);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const placed = snapshot.embeds.find(({ nodeKey }) => nodeKey === previewKey)?.embed;
  const embed = placed?.kind === "image" || placed?.kind === "snippet" ? placed : null;

  const edit = (fn: () => void) => {
    editorRef.current?.update(fn);
    editorRef.current?.focus();
  };

  return (
    <LexicalComposer initialConfig={{ ...COMPOSER_EDITOR_CONFIG, namespace: "preview-focus-test" }}>
      <EditorRefPlugin editorRef={editorRef} />
      <ComposerEditorPlugin onKeyDown={() => false} onPaste={() => false} onUpdate={setSnapshot} />
      <EmbedTokenContext value={{ onPreview: setPreviewKey, imageNumbers: new Map() }}>
        <PlainTextPlugin
          contentEditable={<ContentEditable ref={rootRef} aria-label="Task" />}
          ErrorBoundary={LexicalErrorBoundary}
        />
      </EmbedTokenContext>
      <ComposerEmbedPreviewDialog
        embed={embed}
        returnFocusRef={rootRef}
        onClose={() => setPreviewKey(null)}
        onRemove={() => {
          if (previewKey !== null) edit(() => $removeEmbedNode(previewKey));
        }}
        onMoveToInput={() => {
          if (previewKey === null || embed?.kind !== "snippet") return;
          const content = embed.content;
          edit(() => $replaceEmbedWithText(previewKey, content));
        }}
      />
      <button type="button">Elsewhere</button>
    </LexicalComposer>
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

async function renderComposer() {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Composer />);
  });
  for (let tries = 0; tries < 20 && !editorRef.current?.getRootElement(); tries++) await settle();

  const editor = editorRef.current;
  const editable = editor?.getRootElement();
  if (!editor || !editable) throw new Error("The composer did not mount.");

  return { editor, editable };
}

// Builds `[chip] tail` and puts the caret `caret` characters into ` tail`.
async function typeDraft(editor: LexicalEditor, embed: PreviewableEmbed, caret: number) {
  await act(async () => {
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        $getRoot().clear().append(paragraph);
        paragraph.select();
        plugins.$insertEmbedsAtSelection([embed]);
        const tail = $getRoot().getLastDescendant();
        if (!$isTextNode(tail)) throw new Error("The chip has no trailing text.");
        tail.setTextContent(" tail");
        tail.select(caret, caret);
      },
      { discrete: true },
    );
  });
}

const readDraft = (editor: LexicalEditor) =>
  editor.read(() =>
    plugins
      .$readSnapshot()
      .segments.map((segment) =>
        segment.kind === "text"
          ? segment.text
          : `[${segment.embed.kind === "image" ? segment.embed.name : segment.embed.kind}]`,
      )
      .join(""),
  );

const previewPopup = () => document.querySelector('[role="dialog"]');

const typeKey = (editor: LexicalEditor, key: string) =>
  act(async () => {
    editor.update(
      () => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("The composer has no caret.");
        selection.insertText(key);
      },
      { discrete: true },
    );
  });

async function openPreview() {
  const chip = document.querySelector("[data-embed-kind]");
  if (chip === null) throw new Error("The chip did not render.");
  await act(async () => {
    const init = { bubbles: true, cancelable: true, detail: 1 };
    if (chip.dispatchEvent(new MouseEvent("mousedown", init))) {
      throw new Error("The chip should keep focus where it was on mousedown.");
    }
    chip.dispatchEvent(new MouseEvent("click", init));
  });
  await settle();

  const popup = previewPopup();
  if (popup === null) throw new Error("The preview did not open.");

  return popup;
}

const clickButton = (popup: Element, name: string) =>
  act(async () => {
    const button = [...popup.querySelectorAll("button")].find(
      (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === name,
    );
    if (button === undefined) throw new Error(`The preview has no ${name} button.`);
    button.click();
  });

const pressEscape = (popup: Element) =>
  act(async () => {
    popup.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

describe("composer embed preview focus return", () => {
  test.each([
    ["Escape", pressEscape],
    ["Done", (popup: Element) => clickButton(popup, "Done")],
    ["the close button", (popup: Element) => clickButton(popup, "Close preview")],
  ])("closing with %s keeps the caret at the end of the draft", async (_label, close) => {
    const { editor, editable } = await renderComposer();
    await typeDraft(editor, IMAGE, 5);
    await act(async () => editable.focus());
    const focusCalls = modelWebKitFocus(editor, editable);

    await close(await openPreview());
    await settle();
    await typeKey(editor, "x");

    expect(previewPopup()).toBeNull();
    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe("[shot.png] tailx");
    expect(focusCalls.raw).toBe(0);
  });

  test("closing mid-draft keeps the caret where it was", async () => {
    const { editor, editable } = await renderComposer();
    await typeDraft(editor, IMAGE, 3);
    await act(async () => editable.focus());
    const focusCalls = modelWebKitFocus(editor, editable);

    await pressEscape(await openPreview());
    await settle();
    await typeKey(editor, "x");

    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe("[shot.png] taxil");
    expect(focusCalls.raw).toBe(0);
  });

  test.each([
    [5, "tailx"],
    [3, "taxil"],
  ])("removing the chip with the caret at %i keeps typing in place", async (caret, expected) => {
    const { editor, editable } = await renderComposer();
    await typeDraft(editor, IMAGE, caret);
    await act(async () => editable.focus());
    const focusCalls = modelWebKitFocus(editor, editable);

    await clickButton(await openPreview(), "Remove");
    await settle();
    await typeKey(editor, "x");

    expect(previewPopup()).toBeNull();
    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe(expected);
    expect(focusCalls.raw).toBe(0);
  });

  test("moving a snippet into the input leaves the caret after the moved text", async () => {
    const { editor, editable } = await renderComposer();
    await typeDraft(editor, SNIPPET, 5);
    await act(async () => editable.focus());
    const focusCalls = modelWebKitFocus(editor, editable);

    await clickButton(await openPreview(), "Move to input");
    await settle();
    await typeKey(editor, "x");

    expect(previewPopup()).toBeNull();
    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe("one\ntwox tail");
    expect(focusCalls.raw).toBe(0);
  });

  test("closing a preview opened while focus was elsewhere returns to the saved caret", async () => {
    const { editor, editable } = await renderComposer();
    await typeDraft(editor, IMAGE, 3);
    const elsewhere = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Elsewhere",
    );
    if (elsewhere === undefined) throw new Error("The outside button did not render.");
    await act(async () => elsewhere.focus());
    const focusCalls = modelWebKitFocus(editor, editable);

    await pressEscape(await openPreview());
    await settle();
    await typeKey(editor, "x");

    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe("[shot.png] taxil");
    expect(focusCalls.raw).toBe(0);
  });
});
