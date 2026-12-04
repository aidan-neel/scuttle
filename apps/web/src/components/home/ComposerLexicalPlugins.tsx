import type { InitialConfigType } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isNodeSelection,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  BEFORE_INPUT_COMMAND,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  DROP_COMMAND,
  type EditorState,
  INPUT_COMMAND,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
  type LexicalNode,
  mergeRegister,
  type NodeKey,
  PASTE_COMMAND,
  type RangeSelection,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SELECTION_FOCUS_TAG,
} from "lexical";
import { useEffect, useEffectEvent } from "react";
import {
  $createComposerEmbedNode,
  $isComposerEmbedNode,
  ComposerEmbedNode,
} from "./ComposerEmbedNode.tsx";
import {
  type ComposerEmbed,
  type ComposerSegment,
  shouldEmbedPastedText,
} from "./composerEmbeds.ts";
import { createDraftAutosave, readComposerDraft } from "./composerDrafts.ts";
import {
  type HistoryBrowse,
  readComposerHistory,
  stepHistoryDown,
  stepHistoryUp,
} from "./composerHistory.ts";
import { type TriggerChar, triggerInsertion } from "./composerTriggers.ts";

export interface EditorCaret {
  readonly nodeKey: NodeKey;
  readonly text: string;
  readonly offset: number;
}

interface PlacedEmbed {
  readonly nodeKey: NodeKey;
  readonly embed: ComposerEmbed;
}

export interface EditorSnapshot {
  readonly segments: ReadonlyArray<ComposerSegment>;
  readonly embeds: ReadonlyArray<PlacedEmbed>;
  readonly caret: EditorCaret | null;
}

export const EMPTY_SNAPSHOT: EditorSnapshot = { segments: [], embeds: [], caret: null };

export const COMPOSER_EDITOR_CONFIG: InitialConfigType = {
  namespace: "scuttle-composer",
  nodes: [ComposerEmbedNode],
  onError: (error) => {
    throw error;
  },
};

export const COMPOSER_HISTORY_TAG = "composer-history";
export const DRAFT_RESTORE_TAG = "composer-draft-restore";
export type ComposerHistoryBrowse = HistoryBrowse<EditorState>;

const $inlineChildren = (): ReadonlyArray<ReadonlyArray<LexicalNode>> =>
  $getRoot()
    .getChildren()
    .map((block) => ($isElementNode(block) ? block.getChildren() : [block]));

const $embedNodes = (): ReadonlyArray<ComposerEmbedNode> =>
  $inlineChildren().flat().filter($isComposerEmbedNode);

function $readCaret(): EditorCaret | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const node = selection.anchor.getNode();
  if (!$isTextNode(node)) return null;
  return { nodeKey: node.getKey(), text: node.getTextContent(), offset: selection.anchor.offset };
}

export function $readSnapshot(): EditorSnapshot {
  const segments: ComposerSegment[] = [];
  const embeds: PlacedEmbed[] = [];
  let text = "";
  const flush = () => {
    if (text.length > 0) segments.push({ kind: "text", text });
    text = "";
  };
  $inlineChildren().forEach((children, index) => {
    if (index > 0) text += "\n";
    for (const child of children) {
      if ($isComposerEmbedNode(child)) {
        flush();
        const embed = child.getEmbed();
        segments.push({ kind: "embed", embed });
        embeds.push({ nodeKey: child.getKey(), embed });
      } else if ($isLineBreakNode(child)) {
        text += "\n";
      } else {
        text += child.getTextContent();
      }
    }
  });
  flush();
  return { segments, embeds, caret: $readCaret() };
}

const $rangeSelection = (): RangeSelection => {
  const selection = $getSelection();
  if ($isRangeSelection(selection)) return selection;
  $getRoot().selectEnd();
  const fallback = $getSelection();
  if (!$isRangeSelection(fallback)) throw new Error("Composer could not place a caret.");
  return fallback;
};

export function $insertEmbedsAtSelection(embeds: ReadonlyArray<ComposerEmbed>): void {
  if (embeds.length === 0) return;
  $rangeSelection().insertNodes(
    embeds.flatMap((embed) => [$createComposerEmbedNode(embed), $createTextNode(" ")]),
  );
}

export function $replaceRangeWithEmbed(
  nodeKey: NodeKey,
  start: number,
  end: number,
  embed: ComposerEmbed,
): void {
  const node = $getNodeByKey(nodeKey);
  if (!$isTextNode(node)) return;
  const followedBySpace = /^\s/.test(node.getTextContent().slice(end));
  const embedNode = $createComposerEmbedNode(embed);
  node
    .select(start, end)
    .insertNodes(followedBySpace ? [embedNode] : [embedNode, $createTextNode(" ")]);
  const next = embedNode.getNextSibling();
  if (followedBySpace && $isTextNode(next)) next.select(1, 1);
}

export function $replaceRangeWithText(
  nodeKey: NodeKey,
  start: number,
  end: number,
  text: string,
): void {
  const node = $getNodeByKey(nodeKey);
  if ($isTextNode(node)) node.spliceText(start, end - start, text, true);
}

export function $insertTriggerAtSelection(char: TriggerChar): void {
  const selection = $rangeSelection();
  const anchor = selection.anchor.getNode();
  const before = $isTextNode(anchor)
    ? anchor.getTextContent().slice(0, selection.anchor.offset)
    : "";
  selection.insertText(triggerInsertion(before, char));
}

const $removeWithTrailingSpace = (node: ComposerEmbedNode) => {
  const next = node.getNextSibling();
  if ($isTextNode(next) && next.getTextContent().startsWith(" ")) next.spliceText(0, 1, "");
  node.remove();
};

export function $removeEmbeds(predicate: (embed: ComposerEmbed) => boolean): void {
  for (const node of $embedNodes()) {
    if (predicate(node.getEmbed())) $removeWithTrailingSpace(node);
  }
}

export function $replaceEmbedWithText(nodeKey: NodeKey, text: string): void {
  const node = $getNodeByKey(nodeKey);
  if (!$isComposerEmbedNode(node)) return;
  const placeholder = $createTextNode("");
  node.replace(placeholder);
  placeholder.select(0, 0).insertRawText(text);
}

export function $removeEmbedNode(nodeKey: NodeKey): void {
  const node = $getNodeByKey(nodeKey);
  if ($isComposerEmbedNode(node)) $removeWithTrailingSpace(node);
}

function $deleteSelectedEmbeds(): boolean {
  const selection = $getSelection();
  if (!$isNodeSelection(selection)) return false;
  const nodes = selection.getNodes().filter($isComposerEmbedNode);
  const first = nodes[0];
  if (!first) return false;
  first.selectPrevious();
  for (const node of nodes) node.remove();
  return true;
}

export function $clearComposer(): void {
  const root = $getRoot();
  root.clear();
  root.append($createParagraphNode());
  root.selectEnd();
}

type CaretEdge = "first" | "last";

function $isSelectionOnEdgeLine(edge: CaretEdge): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return false;
  const { offset } = selection.anchor;
  const node = selection.anchor.getNode();
  if ($isRootNode(node)) return true;
  const block = node.getTopLevelElement();
  if (block === null) return true;
  const outerSibling = edge === "first" ? block.getPreviousSibling() : block.getNextSibling();
  if (outerSibling !== null) return false;
  if ($isTextNode(node)) {
    const text = node.getTextContent();
    if ((edge === "first" ? text.slice(0, offset) : text.slice(offset)).includes("\n")) {
      return false;
    }
    const siblings = edge === "first" ? node.getPreviousSiblings() : node.getNextSiblings();
    return !siblings.some($isLineBreakNode);
  }
  if (!$isElementNode(node)) return true;
  const children = node.getChildren();
  const side = edge === "first" ? children.slice(0, offset) : children.slice(offset);
  return !side.some($isLineBreakNode);
}

export const $isSelectionOnFirstLine = (): boolean => $isSelectionOnEdgeLine("first");
export const $isSelectionOnLastLine = (): boolean => $isSelectionOnEdgeLine("last");

function isCaretOnEdgeVisualLine(root: HTMLElement, edge: CaretEdge): boolean {
  const selection = root.ownerDocument.getSelection();
  if (selection === null || selection.rangeCount === 0) return true;
  const caret = selection.getRangeAt(0).getClientRects()[0];
  if (caret === undefined || caret.height === 0) return true;
  const content = root.ownerDocument.createRange();
  content.selectNodeContents(root);
  const rects = Array.from(content.getClientRects()).filter((rect) => rect.height > 0);
  if (rects.length === 0) return true;
  const tolerance = caret.height / 2;
  if (edge === "first") return caret.top - Math.min(...rects.map((r) => r.top)) < tolerance;
  return Math.max(...rects.map((r) => r.bottom)) - caret.bottom < tolerance;
}

function isCaretOnEdgeLine(editor: LexicalEditor, edge: CaretEdge): boolean {
  const logical = editor.getEditorState().read(() => $isSelectionOnEdgeLine(edge));
  if (!logical) return false;
  const root = editor.getRootElement();
  return root === null || isCaretOnEdgeVisualLine(root, edge);
}

export function $setComposerPlainText(text: string, placeAtStart = false): void {
  $clearComposer();
  $rangeSelection().insertRawText(text);
  if (placeAtStart) $getRoot().selectStart();
}

export const snapshotPlainText = (snapshot: EditorSnapshot): string =>
  snapshot.segments.map((segment) => (segment.kind === "text" ? segment.text : "\uFFFC")).join("");

export function stepComposerHistory(
  editor: LexicalEditor,
  event: KeyboardEvent,
  browse: ComposerHistoryBrowse,
): ComposerHistoryBrowse | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  const up = event.key === "ArrowUp";
  if (!up && (event.key !== "ArrowDown" || browse.kind === "idle")) return null;
  if (!isCaretOnEdgeLine(editor, up ? "first" : "last")) return null;
  const step = up
    ? stepHistoryUp(browse, readComposerHistory(), editor.getEditorState())
    : stepHistoryDown(browse);
  if (step === null) return null;
  event.preventDefault();
  if (step.kind === "restore") {
    editor.setEditorState(step.stash, { tag: COMPOSER_HISTORY_TAG });
  } else {
    editor.update(() => $setComposerPlainText(step.text, step.caret === "start"), {
      tag: COMPOSER_HISTORY_TAG,
    });
  }
  return step.browse;
}

type ComposerPaste =
  | { readonly kind: "files"; readonly files: ReadonlyArray<File> }
  | { readonly kind: "snippet"; readonly text: string };

export function classifyComposerPaste(event: ClipboardEvent): ComposerPaste | null {
  const data = event.clipboardData;
  if (!data) return null;
  const files = Array.from(data.files);
  if (files.length > 0) return { kind: "files", files };
  const text = data.getData("text/plain");
  if (data.types.includes("application/x-lexical-editor") || !shouldEmbedPastedText(text)) {
    return null;
  }
  return { kind: "snippet", text };
}

const canonicalPunctuation = (text: string): string =>
  text
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[-\u2010-\u2015]+/g, "-");

const isSmartPunctuation = (typed: string, replacement: string): boolean =>
  typed !== replacement && canonicalPunctuation(typed) === canonicalPunctuation(replacement);

function $keepTypedText(event: InputEvent): number | null {
  if (event.inputType !== "insertReplacementText" || !event.cancelable || event.isComposing) {
    return null;
  }

  const text = event.dataTransfer?.getData("text/plain") ?? event.data;
  const [range] = event.getTargetRanges();
  const selection = $getSelection();
  if (text === null || !range || !$isRangeSelection(selection)) return null;

  const replacement = selection.clone();
  replacement.applyDOMRange(range);

  const replacedText = replacement.getTextContent();
  if (isSmartPunctuation(replacedText, text)) {
    event.preventDefault();
    const end = replacement.isBackward() ? replacement.anchor : replacement.focus;
    selection.anchor.set(end.key, end.offset, end.type);
    selection.focus.set(end.key, end.offset, end.type);
    return replacedText.length - text.length;
  }

  if (text !== ". " || (replacedText !== " " && replacedText !== "\u00a0")) return null;

  const end = replacement.focus;
  const caretAfterSpace = selection.isCollapsed() && selection.anchor.is(end);
  if (!caretAfterSpace && !selection.is(replacement)) return null;

  event.preventDefault();
  selection.anchor.set(end.key, end.offset, end.type);
  selection.insertText(" ");

  return 0;
}

function $moveCaret(distance: number) {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return;

  const node = selection.focus.getNode();
  if (!$isTextNode(node)) return;

  const offset = Math.min(
    Math.max(selection.focus.offset + distance, 0),
    node.getTextContentSize(),
  );
  node.select(offset, offset);
}

interface ComposerEditorPluginProps {
  readonly onKeyDown: (event: KeyboardEvent) => boolean;
  readonly onPaste: (event: ClipboardEvent) => boolean;
  readonly onUpdate: (snapshot: EditorSnapshot, tags: ReadonlySet<string>) => void;
}

export function ComposerEditorPlugin({ onKeyDown, onPaste, onUpdate }: ComposerEditorPluginProps) {
  const [editor] = useLexicalComposerContext();
  const keyDown = useEffectEvent(onKeyDown);
  const paste = useEffectEvent(onPaste);
  const update = useEffectEvent(onUpdate);

  useEffect(() => {
    // WebKit restores the caret as if a cancelled substitution had applied, so it lands
    // short by the length difference; put it back once the key's input event lands.
    let caretLag = 0;

    return mergeRegister(
      editor.registerCommand(
        BEFORE_INPUT_COMMAND,
        (event) => {
          if (event.inputType !== "insertReplacementText") caretLag = 0;
          const lag = $keepTypedText(event);
          if (lag === null) return false;
          caretLag += lag;
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        INPUT_COMMAND,
        () => {
          const lag = caretLag;
          caretLag = 0;
          if (lag !== 0) editor.update(() => $moveCaret(lag));
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (keyDown(event)) return true;
          if (event.key !== "Backspace" && event.key !== "Delete") return false;
          if (!$deleteSelectedEmbeds()) return false;
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => event instanceof ClipboardEvent && paste(event),
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        DROP_COMMAND,
        (event) => {
          if (!event.dataTransfer?.types.includes("Files")) return false;
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerUpdateListener(({ editorState, tags }) => {
        update(editorState.read($readSnapshot, { editor }), tags);
      }),
    );
  }, [editor]);

  return null;
}

export const $readDraftText = (): string =>
  $readSnapshot()
    .segments.map((segment) => (segment.kind === "text" ? segment.text : ""))
    .join("");

export const keepFocusTags = (editor: LexicalEditor) =>
  editor.getRootElement()?.contains(document.activeElement)
    ? []
    : [SKIP_SELECTION_FOCUS_TAG, SKIP_DOM_SELECTION_TAG];

export function ComposerDraftPlugin({ draftKey }: { readonly draftKey: string }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const saved = readComposerDraft(draftKey);
    const hasContent = editor.getEditorState().read(() => $readSnapshot().segments.length > 0);
    if (saved !== null || hasContent) {
      editor.update(() => $setComposerPlainText(saved ?? ""), {
        tag: [DRAFT_RESTORE_TAG, ...keepFocusTags(editor)],
      });
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    }
    let lastText = saved ?? "";
    const autosave = createDraftAutosave({ key: draftKey });
    const unregister = editor.registerUpdateListener(({ editorState, tags }) => {
      if (tags.has(DRAFT_RESTORE_TAG) || tags.has(COMPOSER_HISTORY_TAG)) return;
      const text = editorState.read($readDraftText, { editor });
      if (text === lastText) return;
      lastText = text;
      autosave.queue(text);
    });
    return () => {
      unregister();
      autosave.dispose();
    };
  }, [editor, draftKey]);

  return null;
}
