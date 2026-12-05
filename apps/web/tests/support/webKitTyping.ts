import { expect } from "bun:test";
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  BEFORE_INPUT_COMMAND,
  COMMAND_PRIORITY_LOW,
  type EditorState,
  KEY_DOWN_COMMAND,
  type LexicalCommand,
  type LexicalEditor,
  mergeRegister,
} from "lexical";

export interface WebKitSubstitution {
  readonly start: number;
  readonly end: number;
  readonly data: string;
}

export interface WebKitKey {
  readonly key: string;
  readonly substitutions: ReadonlyArray<WebKitSubstitution>;
  readonly beforeInput: boolean;
}

type Firing = readonly [order: "after-input" | "before-input", start: number, end: number];

export const dash = (order: Firing[0], start: number): readonly [Firing, string] => [
  [order, start, start + 2],
  "—",
];

export const ellipsis = (order: Firing[0], start: number): readonly [Firing, string] => [
  [order, start, start + 3],
  "…",
];

export const quote = (
  order: Firing[0],
  start: number,
  curly: string,
): readonly [Firing, string] => [[order, start, start + 1], curly];

export function webKitKeys(
  text: string,
  firings: Readonly<Record<number, ReadonlyArray<readonly [Firing, string]>>>,
): ReadonlyArray<WebKitKey> {
  return Array.from(text, (key, index) => {
    const fired = firings[index] ?? [];
    return {
      key,
      beforeInput: fired.some(([[order]]) => order === "before-input"),
      substitutions: fired.map(([[, start, end], data]) => ({ start, end, data })),
    };
  });
}

// Lexical binds queueMicrotask when it loads. When another test file loaded it under a happy-dom
// window that has since closed, its queued commits never run, so the editor is read through
// editor.read, which commits them first, as a browser would have by the next event.
const commitPending = (editor: LexicalEditor) => editor.read(() => {});

export const readDraft = (editor: LexicalEditor) => editor.read(() => $getRoot().getTextContent());

function $readCaret() {
  const selection = $getSelection();
  return $isRangeSelection(selection) && selection.isCollapsed() ? selection.focus.offset : null;
}

const caretIn = (state: EditorState) => state.read($readCaret);

export const readCaret = (editor: LexicalEditor) => editor.read($readCaret);

export function $selectText(start: number, end = start) {
  const node = $getRoot().getFirstDescendant();
  if (!$isTextNode(node)) throw new Error("Composer text is missing");
  node.select(start, end);
}

function domText(editable: HTMLElement) {
  const text = editable.querySelector("[data-lexical-text]")?.firstChild;
  return text instanceof Text ? text : null;
}

function domSelection() {
  const selection = document.getSelection();
  if (!selection) throw new Error("Document has no selection");
  return selection;
}

function placeDOMCaret(editable: HTMLElement, offset: number) {
  const text = domText(editable);
  if (text) domSelection().collapse(text, offset);
}

function beforeInputEvent(inputType: string, data: string, range?: Range) {
  return Object.assign(new InputEvent("beforeinput", { inputType, data, cancelable: true }), {
    getTargetRanges: () => (range ? [range] : []),
  });
}

// Lexical skips the DOM selection when it loaded before any DOM existed, which depends on the
// test file that loaded it first. This does that part the way a browser build would: plain
// typing goes to the DOM natively, and Lexical's caret is written back to the DOM.
export function syncLexicalWithDOM(editor: LexicalEditor, editable: HTMLElement) {
  return mergeRegister(
    editor.registerCommand(
      BEFORE_INPUT_COMMAND,
      (event) => event.inputType === "insertText" && domText(editable) !== null,
      COMMAND_PRIORITY_LOW,
    ),
    editor.registerUpdateListener(({ editorState, prevEditorState }) => {
      const caret = caretIn(editorState);
      if (caret !== null && caret !== caretIn(prevEditorState)) placeDOMCaret(editable, caret);
    }),
  );
}

function $selectDOMCaret() {
  const node = $getRoot().getFirstDescendant();
  if (!$isTextNode(node)) return;
  const offset = Math.min(domSelection().anchorOffset, node.getTextContentSize());
  node.select(offset, offset);
}

function readInput(editor: LexicalEditor, editable: HTMLElement) {
  const text = domText(editable)?.data;
  editor.update(
    () => {
      const node = $getRoot().getFirstDescendant();
      if ($isTextNode(node) && text !== undefined) node.setTextContent(text);
      $selectDOMCaret();
    },
    { discrete: true },
  );
}

function dispatchInEditor<T extends Event>(
  editor: LexicalEditor,
  command: LexicalCommand<T>,
  event: T,
) {
  editor.update(
    () => {
      $selectDOMCaret();
      editor.dispatchCommand(command, event);
    },
    { discrete: true },
  );
}

function substitute(
  editor: LexicalEditor,
  editable: HTMLElement,
  substitutions: ReadonlyArray<WebKitSubstitution>,
) {
  const text = domText(editable);
  if (!text) throw new Error("Composer text failed to render");
  const caret = domSelection().anchorOffset;

  for (const { start, end, data } of substitutions) {
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    const replace = beforeInputEvent("insertReplacementText", data, range);
    dispatchInEditor(editor, BEFORE_INPUT_COMMAND, replace);
    expect(replace.defaultPrevented).toBe(true);
  }

  const shrink = substitutions.reduce(
    (sum, { start, end, data }) => sum + end - start - data.length,
    0,
  );
  placeDOMCaret(editable, caret - shrink);
}

export function typeLikeWebKit(editor: LexicalEditor, editable: HTMLElement, step: WebKitKey) {
  const { key, substitutions, beforeInput } = step;
  commitPending(editor);
  dispatchInEditor(editor, KEY_DOWN_COMMAND, new KeyboardEvent("keydown", { key }));

  const typing = beforeInputEvent("insertText", key);
  dispatchInEditor(editor, BEFORE_INPUT_COMMAND, typing);
  const text = domText(editable);
  if (!text) {
    editor.update(() => $getRoot().selectEnd().insertText(key), { discrete: true });
  } else if (!typing.defaultPrevented) {
    const caret = domSelection().anchorOffset;
    text.insertData(caret, key);
    placeDOMCaret(editable, caret + key.length);
  }

  if (beforeInput) substitute(editor, editable, substitutions);
  readInput(editor, editable);
  if (!beforeInput && substitutions.length > 0) {
    substitute(editor, editable, substitutions);
    editor.update($selectDOMCaret, { discrete: true });
  }
}
