import {
  $getEditor,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  BEFORE_INPUT_COMMAND,
  COMMAND_PRIORITY_HIGH,
  isDOMTextNode,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
  mergeRegister,
  type NodeKey,
  type RangeSelection,
} from "lexical";

interface CaretMark {
  readonly nodeKey: NodeKey;
  readonly offset: number;
}

interface Replacement {
  readonly text: string;
  readonly range: RangeSelection;
  readonly selection: RangeSelection;
}

const canonicalPunctuation = (text: string): string =>
  text
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/…/g, "...")
    .replace(/[-‐-―]+/g, "-");

const isSmartPunctuation = (typed: string, replacement: string): boolean =>
  typed !== replacement && canonicalPunctuation(typed) === canonicalPunctuation(replacement);

function $readReplacement(event: InputEvent): Replacement | null {
  if (event.inputType !== "insertReplacementText" || !event.cancelable || event.isComposing) {
    return null;
  }

  const text = event.dataTransfer?.getData("text/plain") ?? event.data;
  const [target] = event.getTargetRanges();
  const selection = $getSelection();
  if (text === null || !target || !$isRangeSelection(selection)) return null;

  const range = selection.clone();
  range.applyDOMRange(target);

  return { text, range, selection };
}

function $keepDoubleSpace({ text, range, selection }: Replacement): boolean {
  const replaced = range.getTextContent();
  if (text !== ". " || (replaced !== " " && replaced !== " ")) return false;

  const end = range.focus;
  const caretAfterSpace = selection.isCollapsed() && selection.anchor.is(end);
  if (!caretAfterSpace && !selection.is(range)) return false;

  selection.anchor.set(end.key, end.offset, end.type);
  selection.insertText(" ");

  return true;
}

function $readDOMCaret(): CaretMark | null {
  const domSelection = $getEditor().getRootElement()?.ownerDocument.getSelection();
  const anchor = domSelection?.anchorNode;
  if (!domSelection?.isCollapsed || !isDOMTextNode(anchor)) return null;

  const node = $getNearestNodeFromDOMNode(anchor);
  return $isTextNode(node) ? { nodeKey: node.getKey(), offset: domSelection.anchorOffset } : null;
}

function $restoreCaret({ nodeKey, offset }: CaretMark) {
  const node = $getNodeByKey(nodeKey);
  if ($isTextNode(node) && offset <= node.getTextContentSize()) node.select(offset, offset);
}

// WebKit fires smart dash, quote, and ellipsis substitutions with the caret after the typed
// key. When the substitution is cancelled, WebKit still moves the caret back as if it had
// applied, so the caret is restored once WebKit is done, or at the next key if that is sooner.
export function registerSmartPunctuationGuard(editor: LexicalEditor): () => void {
  let caret: CaretMark | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const $flushCaret = () => {
    if (caret) $restoreCaret(caret);
    caret = null;
  };

  return mergeRegister(
    editor.registerCommand(
      BEFORE_INPUT_COMMAND,
      (event) => {
        const replacement = $readReplacement(event);
        if (!replacement) return false;

        const { text, range } = replacement;
        const smart = isSmartPunctuation(range.getTextContent(), text);
        if (!smart && !$keepDoubleSpace(replacement)) return false;

        event.preventDefault();
        if (!smart) return true;

        caret ??= $readDOMCaret();
        clearTimeout(timer);
        timer = setTimeout(() => caret && editor.update($flushCaret), 0);

        return true;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    editor.registerCommand(
      KEY_DOWN_COMMAND,
      () => {
        $flushCaret();
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    ),
    () => clearTimeout(timer),
  );
}
