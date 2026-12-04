import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $getRoot, $isRangeSelection, $getSelection, type LexicalEditor } from "lexical";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ComposerEditorPlugin } from "../../../src/components/home/ComposerLexicalPlugins.tsx";
import { resolveGlobalShortcut } from "../../../src/lib/globalShortcuts.ts";
import { readDraft } from "../../support/webKitTyping.ts";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

async function mountComposer(text: string) {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);

  const editorRef: { current: LexicalEditor | null } = { current: null };
  await act(async () =>
    root?.render(
      <LexicalComposer
        initialConfig={{
          namespace: "composer-global-shortcuts-test",
          onError: (error) => {
            throw error;
          },
        }}
      >
        <EditorRefPlugin editorRef={editorRef} />
        <ComposerEditorPlugin onKeyDown={() => false} onPaste={() => false} onUpdate={() => {}} />
        <PlainTextPlugin
          contentEditable={<ContentEditable aria-label="Task" />}
          ErrorBoundary={LexicalErrorBoundary}
        />
      </LexicalComposer>,
    ),
  );

  const editor = editorRef.current;
  const editable = editor?.getRootElement();
  if (!editor || !editable) throw new Error("Composer failed to mount");

  await act(async () =>
    editor.update(
      () => {
        $getRoot().selectEnd();
        const selection = $getSelection();
        if ($isRangeSelection(selection)) selection.insertText(text);
      },
      { discrete: true },
    ),
  );

  return { editor, editable };
}

type Chord = Partial<Pick<KeyboardEventInit, "ctrlKey" | "altKey" | "shiftKey" | "code">>;

const GLOBAL_CHORDS: ReadonlyArray<readonly [string, string, Chord]> = [
  ["Ctrl+B", "b", { ctrlKey: true }],
  ["Ctrl+K", "k", { ctrlKey: true }],
  ["Ctrl+,", ",", { ctrlKey: true }],
  ["Ctrl+N", "n", { ctrlKey: true }],
  ["Ctrl+Shift+N", "N", { ctrlKey: true, shiftKey: true }],
  ["Ctrl+W", "w", { ctrlKey: true }],
  ["Ctrl+1", "1", { ctrlKey: true, code: "Digit1" }],
  ["Ctrl+Tab", "Tab", { ctrlKey: true }],
  ["Ctrl+Shift+Tab", "Tab", { ctrlKey: true, shiftKey: true }],
  ["Alt+[", "[", { altKey: true, code: "BracketLeft" }],
  ["Alt+]", "]", { altKey: true, code: "BracketRight" }],
  ["Alt+2", "2", { altKey: true, code: "Digit2" }],
];

function pressInComposer(editable: HTMLElement, key: string, chord: Chord) {
  const reached: KeyboardEvent[] = [];
  const record = (event: KeyboardEvent) => reached.push(event);
  window.addEventListener("keydown", record);
  editable.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...chord }),
  );
  window.removeEventListener("keydown", record);

  return reached;
}

describe("composer and global shortcuts", () => {
  test.each(GLOBAL_CHORDS)(
    "%s pressed in the composer reaches the app shell unclaimed and leaves the draft as typed",
    async (_label, key, chord) => {
      const { editor, editable } = await mountComposer("keep this draft");

      const reached = pressInComposer(editable, key, chord);

      expect(reached).toHaveLength(1);
      const [event] = reached;
      expect(event?.defaultPrevented).toBe(false);
      expect(
        resolveGlobalShortcut(event as KeyboardEvent, {
          isMac: false,
          isDesktop: true,
          isEditableTarget: true,
        }),
      ).not.toBeNull();
      expect(readDraft(editor)).toBe("keep this draft");
    },
  );

  test.each([
    ["Ctrl+I", "i"],
    ["Ctrl+U", "u"],
  ])("%s stays with the editor so the browser cannot format the draft", async (_label, key) => {
    const { editor, editable } = await mountComposer("keep this draft");

    const [event] = pressInComposer(editable, key, { ctrlKey: true });

    expect(event?.defaultPrevented).toBe(true);
    expect(readDraft(editor)).toBe("keep this draft");
  });
});
