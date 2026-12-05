import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { BEFORE_INPUT_COMMAND, type LexicalEditor } from "lexical";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  $setComposerPlainText,
  ComposerEditorPlugin,
} from "../../../src/components/home/ComposerLexicalPlugins.tsx";
import { COMPOSER_TYPING_PROPS } from "../../../src/components/home/ComposerEditorField.tsx";
import {
  $selectText,
  dash,
  ellipsis,
  quote,
  readCaret,
  readDraft,
  syncLexicalWithDOM,
  typeLikeWebKit,
  webKitKeys,
} from "../../support/webKitTyping.ts";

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

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

const MAC_TRACES = [
  [
    "ab--cd ef",
    { 4: [dash("after-input", 2)], 5: [dash("before-input", 2)], 6: [dash("before-input", 2)] },
  ],
  ["wait... ok", { 7: [ellipsis("after-input", 4)] }],
  [
    `ls --all 'x' "y" wait... ok`,
    {
      5: [dash("after-input", 3)],
      8: [dash("after-input", 3)],
      10: [quote("after-input", 9, "\u2018")],
      11: [quote("before-input", 9, "\u2018")],
      12: [quote("before-input", 9, "\u2018")],
      14: [quote("after-input", 11, "\u2019")],
      15: [quote("before-input", 13, "\u201c")],
      16: [quote("before-input", 13, "\u201c")],
      21: [quote("after-input", 15, "\u201d")],
      24: [ellipsis("after-input", 21)],
    },
  ],
] as const;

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

      await dispatchBeforeInput(editor, editable, "command for", {
        inputType,
        data: ". ",
        start,
        end: 8,
      });

      expect(readDraft(editor)).toBe(expected);
    },
  );

  test.each([
    ["an em dash", "ls --all", 3, 5, 6, "\u2014"],
    ["an en dash", "ls --all", 3, 5, 6, "\u2013"],
    ["an opening single quote", "echo 'x'", 5, 6, 7, "\u2018"],
    ["a closing single quote", "echo 'x'", 7, 8, 8, "\u2019"],
    ["an opening double quote", 'echo "x"', 5, 6, 7, "\u201c"],
    ["a closing double quote", 'echo "x"', 7, 8, 8, "\u201d"],
    ["an ellipsis", "wait... ok", 4, 7, 8, "\u2026"],
  ])(
    "keeps typed ASCII and the caret when WebKit substitutes %s",
    async (_name, typed, start, end, caret, smart) => {
      const { editor, editable } = await mountComposer();

      const { handled, event } = await dispatchBeforeInput(editor, editable, typed, {
        inputType: "insertReplacementText",
        data: smart,
        start,
        end,
        caret,
      });

      expect(handled).toBe(true);
      expect(event.defaultPrevented).toBe(true);
      expect(readDraft(editor)).toBe(typed);
      expect(readCaret(editor)).toBe(caret);
    },
  );

  test.each([
    ["a spelling fix", "insertReplacementText", "teh cat", 0, 3, "the", false, "the cat"],
    ["a typed em dash", "insertText", "ls --all", 3, 5, "\u2014", false, "ls \u2014all"],
    [
      "an IME composition",
      "insertReplacementText",
      "ls --all",
      3,
      5,
      "\u2014",
      true,
      "ls \u2014all",
    ],
  ])(
    "leaves %s to the editor",
    async (_name, inputType, typed, start, end, data, isComposing, expected) => {
      const { editor, editable } = await mountComposer();

      await dispatchBeforeInput(editor, editable, typed, {
        inputType,
        data,
        start,
        end,
        isComposing,
      });

      expect(readDraft(editor)).toBe(expected);
    },
  );

  test.each(
    [
      ["the next key arrives first", false],
      ["WebKit settles between keys", true],
    ].flatMap(([timing, settle]) =>
      MAC_TRACES.map(([typed, firings]) => [typed, timing, settle, firings] as const),
    ),
  )("keeps %j exactly when %s", async (typed, _timing, settle, firings) => {
    const { editor, editable } = await mountComposer();
    syncLexicalWithDOM(editor, editable);

    for (const step of webKitKeys(typed, firings)) {
      await act(async () => {
        typeLikeWebKit(editor, editable, step);
        if (settle) await nextTask();
      });
    }
    await act(nextTask);

    expect(readDraft(editor)).toBe(typed);
    expect(editable.textContent).toBe(typed);
    expect(document.getSelection()?.anchorOffset).toBe(typed.length);
  });
});

interface BeforeInput {
  readonly inputType: string;
  readonly data: string;
  readonly start: number;
  readonly end: number;
  readonly isComposing?: boolean;
  readonly caret?: number;
}

async function dispatchBeforeInput(
  editor: LexicalEditor,
  editable: HTMLElement,
  draft: string,
  { inputType, data, start, end, isComposing = false, caret }: BeforeInput,
) {
  await act(async () => {
    editable.focus();
    editor.update(() => $setComposerPlainText(draft), { discrete: true });
  });

  const text = editable.querySelector("[data-lexical-text]")?.firstChild;
  if (!(text instanceof Text)) throw new Error("Composer text failed to render");
  if (caret !== undefined) document.getSelection()?.collapse(text, caret);

  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);

  const event = Object.assign(
    new InputEvent("beforeinput", { inputType, data, isComposing, cancelable: true }),
    { getTargetRanges: () => [range] },
  );
  let handled = false;
  await act(async () => {
    editor.update(
      () => {
        $selectText(caret ?? start, caret ?? end);
        handled = editor.dispatchCommand(BEFORE_INPUT_COMMAND, event);
      },
      { discrete: true },
    );
  });

  return { handled, event };
}
