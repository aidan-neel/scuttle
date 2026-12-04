import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $getRoot, $isTextNode, BEFORE_INPUT_COMMAND, type LexicalEditor } from "lexical";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  $setComposerPlainText,
  ComposerEditorPlugin,
} from "../../../src/components/home/ComposerLexicalPlugins.tsx";
import { COMPOSER_TYPING_PROPS } from "../../../src/components/home/ComposerSurface.tsx";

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

async function mountComposer() {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);

  const editorRef: { current: LexicalEditor | null } = { current: null };
  await act(async () =>
    root?.render(
      <LexicalComposer
        initialConfig={{
          namespace: "composer-typing-test",
          onError: (error) => {
            throw error;
          },
        }}
      >
        <EditorRefPlugin editorRef={editorRef} />
        <ComposerEditorPlugin onKeyDown={() => false} onPaste={() => false} onUpdate={() => {}} />
        <PlainTextPlugin
          contentEditable={<ContentEditable aria-label="Task" {...COMPOSER_TYPING_PROPS} />}
          ErrorBoundary={LexicalErrorBoundary}
        />
      </LexicalComposer>,
    ),
  );

  const editor = editorRef.current;
  const editable = editor?.getRootElement();
  if (!editor || !editable) throw new Error("Composer failed to mount");

  return { editor, editable };
}

describe("composer typing", () => {
  test("turn off autocorrect and autocapitalize but keep spellcheck on the editable", async () => {
    const { editable } = await mountComposer();

    expect(editable.getAttribute("autocorrect")).toBe("off");
    expect(editable.getAttribute("autocapitalize")).toBe("off");
    expect(editable.getAttribute("spellcheck")).toBe("true");
  });

  test.each([
    ["insertReplacementText", 7, "command  for"],
    ["insertText", 8, "command . for"],
  ])(
    "preserves the intended text when %s inserts a period and space",
    async (inputType, start, expected) => {
      const { editor, editable } = await mountComposer();
      await act(async () => {
        editable.focus();
        editor.update(() => $setComposerPlainText("command for"), { discrete: true });
      });

      const span = editable.querySelector("[data-lexical-text]");
      const text = span?.firstChild;
      if (!(text instanceof Text)) throw new Error("Composer text failed to render");

      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, 8);

      const event = Object.assign(
        new InputEvent("beforeinput", { inputType, data: ". ", cancelable: true }),
        {
          getTargetRanges: () => [range],
        },
      );
      await act(async () => {
        editor.update(
          () => {
            const node = $getRoot().getFirstDescendant();
            if (!$isTextNode(node)) throw new Error("Composer text is missing");
            node.select(start, 8);
            editor.dispatchCommand(BEFORE_INPUT_COMMAND, event);
          },
          { discrete: true },
        );
      });

      const draft = editor.getEditorState().read(() => $getRoot().getTextContent());

      expect(draft).toBe(expected);
    },
  );
});
