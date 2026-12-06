import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  type LexicalEditor,
} from "lexical";
import * as motion from "motion/react";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { modelWebKitFocus } from "../../support/webKitFocus.ts";

type ClientModule = typeof import("react-dom/client");
type CardModule = typeof import("../../../src/components/thread/ApprovalCard.tsx");

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const COMPOSER_ID = "composer-thread-1";
const AT = "2026-12-04T00:00:00.000Z";

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let cardModule: CardModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  cardModule = await import("../../../src/components/thread/ApprovalCard.tsx");
});

// Lexical loaded before this DOM existed, so it cannot read the DOM selection here. A browser whose
// DOM selection has left the editor keeps Lexical's own selection, as Lexical does here while
// `window.event` is one that never moves the caret.
beforeEach(() => {
  Object.defineProperty(window, "event", { value: new Event("focus"), configurable: true });
});

afterEach(async () => {
  Reflect.deleteProperty(window, "event");
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const permission = (id: string): PendingApproval => ({
  id: ApprovalId.make(id),
  threadId: ThreadId.make("thread-1"),
  turnId: TurnId.make("turn-1"),
  kind: "permission",
  title: `Approve Write ${id}`,
  options: [
    { id: "allow", label: "Allow" },
    { id: "decline", label: "Deny" },
  ],
  status: "pending",
  createdAt: AT,
});

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

const deferred = (): Deferred => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

const editorRef: { current: LexicalEditor | null } = { current: null };
const harness: { resolve: (id: string) => void } = { resolve: () => {} };

// Mirrors the thread page: pending permission cards in the turn list, which close once answered,
// and the composer below it.
function Thread({
  initial,
  question,
  leaving,
  respond,
}: {
  readonly initial: ReadonlyArray<PendingApproval>;
  readonly question: boolean;
  readonly leaving: ReadonlyArray<string>;
  readonly respond: (id: string, input: RespondApprovalInput) => Promise<void>;
}) {
  const { ApprovalCard } = cardModule;
  const [approvals, setApprovals] = useState(initial);
  harness.resolve = (id) =>
    setApprovals((prev) =>
      prev.map((item) => (item.id === id ? { ...item, status: "resolved" } : item)),
    );

  return (
    <LexicalComposer
      initialConfig={{
        namespace: "approval-focus-test",
        onError: (error) => {
          throw error;
        },
      }}
    >
      <EditorRefPlugin editorRef={editorRef} />
      <div data-approval-scope="">
        <motion.AnimatePresence initial={false}>
          {approvals
            .filter((approval) => approval.status === "pending")
            .map((approval) => (
              <div key={approval.id} inert={leaving.includes(approval.id)}>
                <ApprovalCard
                  approval={approval}
                  returnFocusId={COMPOSER_ID}
                  onRespond={(input) => respond(approval.id, input)}
                />
              </div>
            ))}
        </motion.AnimatePresence>
      </div>
      <form>
        {question && <div data-question-panel="" tabIndex={-1} />}
        <div hidden={question} inert={question}>
          <PlainTextPlugin
            contentEditable={<ContentEditable id={COMPOSER_ID} aria-label="Message" />}
            ErrorBoundary={LexicalErrorBoundary}
          />
        </div>
      </form>
      <input aria-label="Elsewhere" />
    </LexicalComposer>
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function renderThread(
  approvals: ReadonlyArray<PendingApproval>,
  { question = false, leaving = [] as ReadonlyArray<string> } = {},
) {
  const answer = deferred();
  const respond = mock(async (_id: string, _input: RespondApprovalInput) => answer.promise);
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <Thread initial={approvals} question={question} leaving={leaving} respond={respond} />,
    );
  });
  for (let tries = 0; tries < 20 && !editorRef.current?.getRootElement(); tries++) await settle();

  const editor = editorRef.current;
  const editable = editor?.getRootElement();
  if (!editor || !editable) throw new Error("The composer did not mount.");

  return { editor, editable, respond, answer };
}

// Writes `hello world` with the caret after `hello`, then leaves the editor for the card.
async function typeDraft(editor: LexicalEditor, editable: HTMLElement) {
  await act(async () => {
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        const text = $createTextNode("hello world");
        $getRoot().clear().append(paragraph.append(text));
        text.select(5, 5);
      },
      { discrete: true },
    );
    editable.focus();
  });
}

const typeKey = (editor: LexicalEditor, key: string) =>
  act(async () => {
    editor.update(
      () => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("The composer has no caret.");
        selection.insertText(key);
      },
      { discrete: true },
    );
  });

const readDraft = (editor: LexicalEditor) => editor.read(() => $getRoot().getTextContent());

const card = (id: string) => {
  const element = document.querySelector<HTMLElement>(`[data-approval-id="${id}"]`);
  if (element === null) throw new Error(`Card ${id} is not on screen.`);
  return element;
};

// Stands in for Shift+Tab onto a button, then Enter: happy-dom does not turn Enter into a click.
const pressButton = (cardId: string, label: string) =>
  act(async () => {
    const button = [...card(cardId).querySelectorAll("button")].find(
      (candidate) => candidate.textContent === label,
    );
    if (button === undefined) throw new Error(`Card ${cardId} has no ${label} button.`);
    button.focus();
    button.click();
  });

const resolveCard = (id: string) => act(async () => harness.resolve(id));

const answerArrives = (answer: Deferred) =>
  act(async () => {
    answer.resolve();
    await answer.promise;
  });

describe("permission card focus return", () => {
  test("Deny resolved before the answer returns gives the composer its caret back", async () => {
    const { editor, editable, respond, answer } = await renderThread([permission("write")]);
    await typeDraft(editor, editable);
    const focusCalls = modelWebKitFocus(editor, editable);

    await pressButton("write", "Deny");
    await resolveCard("write");
    await answerArrives(answer);
    await settle();
    await typeKey(editor, "x");

    expect(respond).toHaveBeenCalledWith("write", { optionId: "decline" });
    expect(document.querySelector("[data-approval-id]")).toBeNull();
    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe("hellox world");
    expect(focusCalls.raw).toBe(0);
  });

  test("Allow answered before the card unmounts gives the composer its caret back", async () => {
    const { editor, editable, respond, answer } = await renderThread([permission("write")]);
    await typeDraft(editor, editable);
    const focusCalls = modelWebKitFocus(editor, editable);

    await pressButton("write", "Allow");
    await answerArrives(answer);
    await resolveCard("write");
    await settle();
    await typeKey(editor, "x");

    expect(respond).toHaveBeenCalledWith("write", { optionId: "allow" });
    expect(document.activeElement).toBe(editable);
    expect(readDraft(editor)).toBe("hellox world");
    expect(focusCalls.raw).toBe(0);
  });

  test("answering one of two cards moves focus to the card still waiting", async () => {
    const { editor, editable, answer } = await renderThread([
      permission("first"),
      permission("second"),
    ]);
    await typeDraft(editor, editable);

    await pressButton("first", "Allow");
    await resolveCard("first");
    await answerArrives(answer);
    await settle();

    expect(document.activeElement).toBe(card("second"));
  });

  test("answering a card skips a card that is animating out for the next waiting one", async () => {
    const { editor, editable, answer } = await renderThread(
      [permission("first"), permission("leaving"), permission("second")],
      { leaving: ["leaving"] },
    );
    await typeDraft(editor, editable);

    await pressButton("first", "Allow");
    await resolveCard("first");
    await answerArrives(answer);
    await settle();

    expect(document.activeElement).toBe(card("second"));
  });

  test("answering the last card while a question waits focuses the question", async () => {
    const { answer } = await renderThread([permission("write")], { question: true });

    await pressButton("write", "Deny");
    await resolveCard("write");
    await answerArrives(answer);
    await settle();

    expect(document.activeElement).toBe(document.querySelector("[data-question-panel]"));
  });

  test("focus the reader moved elsewhere while the answer was sent stays there", async () => {
    const { editor, editable, answer } = await renderThread([permission("write")]);
    await typeDraft(editor, editable);
    const elsewhere = document.querySelector<HTMLElement>('[aria-label="Elsewhere"]');
    if (elsewhere === null) throw new Error("The outside input did not render.");

    await pressButton("write", "Deny");
    await act(async () => elsewhere.focus());
    await resolveCard("write");
    await answerArrives(answer);
    await settle();

    expect(document.activeElement).toBe(elsewhere);
  });
});
