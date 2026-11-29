/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from "lexical";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerActionRow } from "../../../src/components/home/ComposerBottomBar.tsx";
import { ComposerEmbedNode } from "../../../src/components/home/ComposerEmbedNode.tsx";
import {
  $isSelectionOnFirstLine,
  $isSelectionOnLastLine,
  $readSnapshot,
  $setComposerPlainText,
  snapshotPlainText,
} from "../../../src/components/home/ComposerLexicalPlugins.tsx";

const makeEditor = () =>
  createEditor({
    namespace: "composer-history-test",
    nodes: [ComposerEmbedNode],
    onError: (error) => {
      throw error;
    },
  });

const lines = (editor: ReturnType<typeof makeEditor>) =>
  editor.getEditorState().read(() => ({
    first: $isSelectionOnFirstLine(),
    last: $isSelectionOnLastLine(),
  }));

const buildTwoLines = (
  select: (a: ReturnType<typeof $createTextNode>, b: ReturnType<typeof $createTextNode>) => void,
) => {
  const editor = makeEditor();
  editor.update(
    () => {
      const a = $createTextNode("first line");
      const b = $createTextNode("second line");
      const paragraph = $createParagraphNode().append(a, $createLineBreakNode(), b);
      $getRoot().clear().append(paragraph);
      select(a, b);
    },
    { discrete: true },
  );
  return editor;
};

describe("composer caret line detection", () => {
  test("an empty editor counts as both first and last line", () => {
    const editor = makeEditor();
    editor.update(() => $setComposerPlainText(""), { discrete: true });
    expect(lines(editor)).toEqual({ first: true, last: true });
  });

  test("a single-line draft is both first and last line", () => {
    const editor = makeEditor();
    editor.update(() => $setComposerPlainText("hello"), { discrete: true });
    expect(lines(editor)).toEqual({ first: true, last: true });
  });

  test("caret on the first of two lines", () => {
    const editor = buildTwoLines((a) => a.select(3, 3));
    expect(lines(editor)).toEqual({ first: true, last: false });
  });

  test("caret on the last of two lines", () => {
    const editor = buildTwoLines((_, b) => b.select(2, 2));
    expect(lines(editor)).toEqual({ first: false, last: true });
  });

  test("a non-collapsed selection never triggers history", () => {
    const editor = buildTwoLines((a) => a.select(0, 4));
    expect(lines(editor)).toEqual({ first: false, last: false });
  });
});

describe("$setComposerPlainText", () => {
  test("replaces the draft and keeps multiline text intact", () => {
    const editor = makeEditor();
    editor.update(() => $setComposerPlainText("old"), { discrete: true });
    editor.update(() => $setComposerPlainText("one\ntwo"), { discrete: true });
    expect(snapshotPlainText(editor.getEditorState().read($readSnapshot))).toBe("one\ntwo");
    expect(lines(editor)).toEqual({ first: false, last: true });
  });

  test("can place the caret at the start so Up keeps walking history", () => {
    const editor = makeEditor();
    editor.update(() => $setComposerPlainText("one\ntwo", true), { discrete: true });
    expect(lines(editor)).toEqual({ first: true, last: false });
  });
});

describe("ComposerActionRow voice pill slot", () => {
  test("renders the voice pill directly left of the voice button", () => {
    const noop = () => {};
    const html = renderToStaticMarkup(
      <ComposerActionRow
        compact={false}
        plusMenu={{
          editorRef: { current: null },
          filesAvailable: false,
          onUpload: noop,
          onMention: noop,
          onSkills: noop,
        }}
        onPlanOff={null}
        uploadingCount={0}
        uploadError={null}
        onDismissUploadError={noop}
        running={false}
        canSend={false}
        hasDraft={false}
        onStop={undefined}
        voice={<span data-testid="voice-button" />}
        voicePill={<span data-testid="voice-pill" />}
      />,
    );
    const pill = html.indexOf("voice-pill");
    const button = html.indexOf("voice-button");
    const send = html.indexOf("Send message");
    expect(pill).toBeGreaterThan(-1);
    expect(pill).toBeLessThan(button);
    expect(button).toBeLessThan(send);
  });
});
