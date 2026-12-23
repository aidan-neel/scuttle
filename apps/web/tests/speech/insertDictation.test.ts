import { describe, expect, test } from "bun:test";
import "../support/lexicalWithoutDom.ts";
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from "lexical";
import {
  $createComposerEmbedNode,
  ComposerEmbedNode,
} from "@/components/home/ComposerEmbedNode.tsx";
import { createPlanEmbed } from "@/components/home/composerEmbeds.ts";
import { insertDictation } from "@/speech/useComposerVoice.ts";

const draftWith = (text: string, anchor: number, focus = anchor) => {
  const editor = createEditor({
    nodes: [ComposerEmbedNode],
    onError: (error) => {
      throw error;
    },
  });
  editor.update(
    () => {
      const node = $createTextNode(text);
      const paragraph = $createParagraphNode();
      $getRoot()
        .clear()
        .append(text.length > 0 ? paragraph.append(node) : paragraph);
      if (text.length > 0) node.select(anchor, focus);
      else paragraph.select();
    },
    { discrete: true },
  );
  return editor;
};

const textOf = (editor: ReturnType<typeof createEditor>) =>
  editor.getEditorState().read(() => $getRoot().getTextContent());

describe("inserting a transcript", () => {
  test.each([
    ["into an empty draft", "", 0, 0, "hello there"],
    ["after a word", "fix", 3, 3, "fix hello there"],
    ["directly before a word", "world", 0, 0, "hello there world"],
    ["between two words", "fix this", 4, 4, "fix hello there this"],
    ["before punctuation", "ok.", 2, 2, "ok hello there."],
    ["over a selection", "fix that bug", 4, 8, "fix hello there bug"],
    ["over a selection made backwards", "fix that bug", 8, 4, "fix hello there bug"],
  ])("%s", (_, draft, anchor, focus, expected) => {
    const editor = draftWith(draft, anchor, focus);

    insertDictation(editor, "hello there", null);

    expect(textOf(editor)).toBe(expected);
  });

  test("keeps a space after a chip", () => {
    const editor = draftWith("", 0);
    editor.update(
      () => {
        $getRoot()
          .selectEnd()
          .insertNodes([$createComposerEmbedNode(createPlanEmbed())]);
      },
      { discrete: true },
    );

    insertDictation(editor, "hello", null);

    expect(textOf(editor)).toEndWith(" hello");
  });
});
