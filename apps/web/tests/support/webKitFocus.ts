import { $getRoot, type LexicalEditor } from "lexical";

// Stands in for WebKit, since Lexical's DOM selection reads and writes are off in this shared test
// DOM: a raw `element.focus()` lands the caret at offset 0 once the selection has left the editable,
// while `editor.focus()` writes the editor's own selection back, which focuses it.
export function modelWebKitFocus(editor: LexicalEditor, editable: HTMLElement) {
  const focus = editable.focus.bind(editable);
  const calls = { raw: 0 };
  editor.registerUpdateListener(({ tags }) => {
    if (tags.has("focus")) focus();
  });
  editable.focus = (options) => {
    calls.raw++;
    focus(options);
    editor.update(() => $getRoot().selectStart(), { discrete: true });
  };

  return calls;
}
