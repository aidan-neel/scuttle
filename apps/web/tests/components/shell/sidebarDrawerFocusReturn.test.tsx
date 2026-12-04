import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $createParagraphNode, $createTextNode, $getRoot, type LexicalEditor } from "lexical";
import { act, useEffect, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { $selectText, readCaret, readDraft } from "../../support/webKitTyping.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type DrawerModule = typeof import("../../../src/components/shell/SidebarDrawer.tsx");

let client: ClientModule;
let routerModule: RouterModule;
let drawer: DrawerModule;
let root: Root | null = null;

// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/drawer", import.meta.dir),
);
let isoLayoutEffect: Record<string, unknown>;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  routerModule = await import("@tanstack/react-router");
  drawer = await import("../../../src/components/shell/SidebarDrawer.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const DRAWER = '[role="dialog"][aria-label="Sidebar"]';
const editorRef: { current: LexicalEditor | null } = { current: null };

function Composer() {
  return (
    <LexicalComposer
      initialConfig={{
        namespace: "sidebar-drawer-focus-return-test",
        onError: (error) => {
          throw error;
        },
      }}
    >
      <EditorRefPlugin editorRef={editorRef} />
      <PlainTextPlugin
        contentEditable={<ContentEditable aria-label="Task" />}
        ErrorBoundary={LexicalErrorBoundary}
      />
    </LexicalComposer>
  );
}

function Shell() {
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const { NarrowSidebarButton, SidebarDrawer } = drawer;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.key !== "b") return;
      event.preventDefault();
      setOpen((prev) => !prev);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div ref={setContainer}>
      <NarrowSidebarButton open={open} onToggle={() => setOpen(!open)} />
      <Composer />
      {container !== null && (
        <SidebarDrawer open={open} onOpenChange={setOpen} container={container}>
          <button type="button">Thread B</button>
        </SidebarDrawer>
      )}
    </div>
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

async function renderShell() {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const router = createRouter({
    routeTree: createRootRoute({ component: Shell }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await router.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={router} />);
  });
  for (let tries = 0; tries < 20 && !editorRef.current?.getRootElement(); tries++) await settle();

  const editor = editorRef.current;
  const editable = editor?.getRootElement();
  if (!editor || !editable) throw new Error("The composer did not mount.");

  return { editor, editable };
}

// Stands in for WebKit, since Lexical's DOM selection reads and writes are off in this shared test
// DOM: a raw `element.focus()` lands the caret at offset 0 once the selection has left the editable,
// while `editor.focus()` writes the editor's own selection back, which focuses it.
function modelWebKit(editor: LexicalEditor, editable: HTMLElement) {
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

async function typeDraft(
  editor: LexicalEditor,
  editable: HTMLElement,
  text: string,
  caret: number,
) {
  await act(async () => {
    editable.focus();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode(text)));
        $selectText(caret);
      },
      { discrete: true },
    );
  });
}

const pressCtrlB = (target: EventTarget) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });

const pressEscape = (target: Element) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

const drawerPopup = () => {
  const popup = document.querySelector(DRAWER);
  if (popup === null) throw new Error("The drawer did not open.");
  return popup;
};

describe("narrow sidebar drawer focus return", () => {
  test.each([
    ["Ctrl+B", (popup: Element) => pressCtrlB(popup)],
    ["Escape", (popup: Element) => pressEscape(popup)],
  ])(
    "closing with %s after opening from the composer keeps the caret at the end of the draft",
    async (_label, close) => {
      const { editor, editable } = await renderShell();
      await typeDraft(editor, editable, "abc", 3);
      const focusCalls = modelWebKit(editor, editable);

      await pressCtrlB(window);
      await settle();
      expect(drawerPopup().contains(document.activeElement)).toBe(true);

      await close(drawerPopup());
      await settle();

      expect(document.querySelector(DRAWER)).toBeNull();
      expect(document.activeElement).toBe(editable);
      expect(focusCalls.raw).toBe(0);
      expect(readDraft(editor)).toBe("abc");
      expect(readCaret(editor)).toBe(3);
    },
  );

  test("closing after opening mid-draft hands focus back through the editor, not the element", async () => {
    const { editor, editable } = await renderShell();
    await typeDraft(editor, editable, "abcd", 2);
    const focusCalls = modelWebKit(editor, editable);
    let editorFocusCalls = 0;
    const editorFocus = editor.focus.bind(editor);
    editor.focus = (...args) => {
      editorFocusCalls++;
      editorFocus(...args);
    };

    await pressCtrlB(window);
    await settle();
    await pressEscape(drawerPopup());
    await settle();

    expect(document.activeElement).toBe(editable);
    expect(editorFocusCalls).toBe(1);
    expect(focusCalls.raw).toBe(0);
  });

  test("closing after opening from the header toggle returns focus to the toggle", async () => {
    await renderShell();
    const toggle = document.querySelector<HTMLButtonElement>("button[aria-expanded]");
    if (toggle === null) throw new Error("The narrow sidebar toggle did not render.");

    await act(async () => {
      toggle.focus();
      toggle.click();
    });
    await settle();
    expect(drawerPopup().contains(document.activeElement)).toBe(true);

    await pressEscape(drawerPopup());
    await settle();

    expect(document.querySelector(DRAWER)).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });
});
