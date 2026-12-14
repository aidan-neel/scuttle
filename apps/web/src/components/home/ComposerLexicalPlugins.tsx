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
  COMMAND_PRIORITY_HIGH,
  DROP_COMMAND,
  type EditorState,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
  type LexicalNode,
  mergeRegister,
  type NodeKey,
  PASTE_COMMAND,
  type RangeSelection,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SELECTION_FOCUS_TAG,
  type UpdateListenerPayload,
} from "lexical";
import { useEffectEvent, useLayoutEffect } from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { resolveGlobalShortcut } from "@/lib/globalShortcuts.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import {
  $createComposerEmbedNode,
  $isComposerEmbedNode,
  ComposerEmbedNode,
} from "./ComposerEmbedNode.tsx";
import {
  type ComposerEmbed,
  type ComposerSegment,
  type StoredImage,
  shouldEmbedPastedText,
  storedImageEmbed,
} from "./composerEmbeds.ts";
import {
  type HistoryBrowse,
  readComposerHistory,
  stepHistoryDown,
  stepHistoryUp,
} from "./composerHistory.ts";
import { registerSmartPunctuationGuard } from "./composerSmartPunctuation.ts";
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

export interface EditorContent {
  readonly segments: ReadonlyArray<ComposerSegment>;
  readonly embeds: ReadonlyArray<PlacedEmbed>;
}

export interface EditorSnapshot extends EditorContent {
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
export const SUBMIT_CLEAR_TAG = "composer-submit-clear";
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

function $readContent(): EditorContent {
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
  return { segments, embeds };
}

export const $readSnapshot = (): EditorSnapshot => ({ ...$readContent(), caret: $readCaret() });

// Every composer plugin reads the same committed state, so the document is walked once per state.
const contentByState = new WeakMap<EditorState, EditorContent>();

export const readEditorContent = (editorState: EditorState, editor: LexicalEditor) => {
  const known = contentByState.get(editorState);
  if (known !== undefined) return known;
  const content = editorState.read($readContent, { editor });
  contentByState.set(editorState, content);

  return content;
};

/** A selection-only update leaves every node clean, so it keeps the content it had before. */
export const isContentUpdate = ({
  dirtyElements,
  dirtyLeaves,
}: Pick<UpdateListenerPayload, "dirtyElements" | "dirtyLeaves">) =>
  dirtyElements.size > 0 || dirtyLeaves.size > 0;

export const updatedEditorContent = (payload: UpdateListenerPayload, editor: LexicalEditor) => {
  const previous = contentByState.get(payload.prevEditorState);
  if (previous !== undefined && !isContentUpdate(payload)) {
    contentByState.set(payload.editorState, previous);
    return previous;
  }

  return readEditorContent(payload.editorState, editor);
};

export const $rangeSelection = (): RangeSelection => {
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
  if ($isTextNode(next) && next.getTextContent().startsWith(" ")) {
    next.spliceText(0, 1, "");
    const selection = $getSelection();
    const points = $isRangeSelection(selection) ? [selection.anchor, selection.focus] : [];
    for (const point of points) {
      if (point.key !== next.getKey() || point.offset === 0) continue;
      point.set(point.key, point.offset - 1, "text");
    }
  }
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

export function $setComposerDraft(text: string, images: ReadonlyArray<StoredImage>): void {
  $setComposerPlainText(text);
  $insertEmbedsAtSelection(images.map((image) => storedImageEmbed(image)));
}

export const snapshotPlainText = (snapshot: Pick<EditorContent, "segments">): string =>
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

export function classifyComposerPaste(event: ClipboardEvent | InputEvent): ComposerPaste | null {
  const data = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
  if (!data) return null;
  const items = Array.from(data.items).filter((item) => item.kind === "file");
  const source = data.files.length ? Array.from(data.files) : items.map((item) => item.getAsFile());
  const files = source.flatMap((file, index) => {
    if (!file) return [];
    const type = items[index]?.type;
    return !file.type && type?.startsWith("image/")
      ? new File([file], file.name || "image", { type })
      : file;
  });
  if (files.length > 0) return { kind: "files", files };
  const text = data.getData("text/plain");
  if (data.types.includes("application/x-lexical-editor") || !shouldEmbedPastedText(text)) {
    return null;
  }
  return { kind: "snippet", text };
}

interface ComposerEditorPluginProps {
  readonly onKeyDown?: (event: KeyboardEvent) => boolean;
  readonly onPaste: (event: ClipboardEvent | InputEvent) => boolean;
  /** `contentChanged` is false when only the selection moved, so the segments are unchanged. */
  readonly onUpdate: (
    snapshot: EditorSnapshot,
    tags: ReadonlySet<string>,
    contentChanged: boolean,
  ) => void;
}

const isAppShortcut = (event: KeyboardEvent) =>
  resolveGlobalShortcut(event, {
    isMac: IS_MAC,
    isDesktop: getDesktopBridge() !== null,
    isEditableTarget: true,
  }) !== null;

export function ComposerEditorPlugin({ onKeyDown, onPaste, onUpdate }: ComposerEditorPluginProps) {
  const [editor] = useLexicalComposerContext();
  const keyDown = useEffectEvent((event: KeyboardEvent) => onKeyDown?.(event) ?? false);
  const paste = useEffectEvent(onPaste);
  const update = useEffectEvent(onUpdate);

  // Registers in the layout phase so it sees the draft restore that runs in the same phase.
  useLayoutEffect(() => {
    return mergeRegister(
      registerSmartPunctuationGuard(editor),
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event) => {
          if (keyDown(event)) return true;
          // Lexical's own keymap would preventDefault mod+B as bold; skip it so AppShell still sees the chord.
          if (isAppShortcut(event)) return true;
          if (event.key !== "Backspace" && event.key !== "Delete") return false;
          if (!$deleteSelectedEmbeds()) return false;
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => ("clipboardData" in event || "dataTransfer" in event) && paste(event),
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
      editor.registerUpdateListener((payload) => {
        const content = updatedEditorContent(payload, editor);
        const caret = payload.editorState.read($readCaret, { editor });
        update({ ...content, caret }, payload.tags, isContentUpdate(payload));
      }),
    );
  }, [editor]);

  return null;
}

export const keepFocusTags = (editor: LexicalEditor) =>
  editor.getRootElement()?.contains(document.activeElement)
    ? []
    : [SKIP_SELECTION_FOCUS_TAG, SKIP_DOM_SELECTION_TAG];
