import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ThreadAttachment } from "@scuttle/contracts";
import {
  $createNodeSelection,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
  UNDO_COMMAND,
} from "lexical";
import { act, createRef, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ComposerHandle } from "../../../src/components/home/Composer.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type SurfaceModule = typeof import("../../../src/components/home/ComposerSurface.tsx");
type PluginsModule = typeof import("../../../src/components/home/ComposerLexicalPlugins.tsx");
type Submitted = { readonly prompt: string; readonly attachments: ReadonlyArray<ThreadAttachment> };

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const DRAFTS_KEY = "scuttle.composerDrafts.v1";
const SHOT = {
  id: "4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
  kind: "image",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
} as const satisfies ThreadAttachment;
const LOGO = {
  id: "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
  kind: "image",
  name: "logo.png",
  mimeType: "image/png",
  sizeBytes: 512,
} as const satisfies ThreadAttachment;

let originalWorkspace: object;
let isoLayoutEffect: object;
let client: ClientModule;
let motion: MotionModule;
let surface: SurfaceModule;
let plugins: PluginsModule;
let realFetch: typeof fetch;
let deleted: string[] = [];
let root: Root | null = null;

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  const state = createInitialWorkspaceState();
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: typeof state) => T) => selector(state),
    useWorkspaceActions: () => ({}),
  }));
  GlobalRegistrator.register({ url: "http://scuttle.test/" });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const id = String(input).split("/api/attachments/")[1];
      if (init?.method === "DELETE" && id !== undefined) deleted.push(decodeURIComponent(id));
      return new Response(null, { status: 204 });
    },
    { preconnect: realFetch.preconnect },
  );
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  surface = await import("../../../src/components/home/ComposerSurface.tsx");
  plugins = await import("../../../src/components/home/ComposerLexicalPlugins.tsx");
});

beforeEach(() => {
  deleted = [];
  localStorage.clear();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await mock.module(WORKSPACE, () => originalWorkspace);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

async function mountComposer(draftKey: string) {
  const composerRef = createRef<ComposerHandle>();
  const editorRef: { current: LexicalEditor | null } = { current: null };
  const submitted: Submitted[] = [];

  const render = (key: string) =>
    act(async () =>
      root?.render(
        <LexicalComposer initialConfig={plugins.COMPOSER_EDITOR_CONFIG}>
          <EditorRefPlugin editorRef={editorRef} />
          <surface.ComposerSurface
            ref={composerRef}
            draftKey={key}
            slash={null}
            onSubmit={(payload) => {
              submitted.push(payload);
            }}
          />
        </LexicalComposer>,
      ),
    );

  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await render(draftKey);
  const editor = editorRef.current;
  if (editor === null || composerRef.current === null)
    throw new Error("The composer did not mount.");

  return { container, editor, composer: composerRef.current, submitted, switchTo: render };
}

const unmount = async () => {
  await act(async () => root?.unmount());
  root = null;
  await settle();
};

const readSegments = (editor: LexicalEditor) =>
  editor.read(() =>
    plugins
      .$readSnapshot()
      .segments.map((segment) =>
        segment.kind === "text"
          ? segment.text
          : `[${segment.embed.kind === "image" ? segment.embed.name : segment.embed.kind}]`,
      ),
  );

const typeAtEnd = (editor: LexicalEditor, text: string) =>
  act(async () => {
    editor.update(
      () => {
        $getRoot().selectEnd();
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("The composer has no caret.");
        selection.insertText(text);
      },
      { discrete: true },
    );
  });

const chipKey = (editor: LexicalEditor, name: string) => {
  const placed = editor
    .read(plugins.$readSnapshot)
    .embeds.find(({ embed }) => embed.kind === "image" && embed.name === name);
  if (placed === undefined) throw new Error(`The ${name} chip is not in the composer.`);

  return placed.nodeKey;
};

const backspaceChip = async (editor: LexicalEditor, name: string) => {
  const key = chipKey(editor, name);
  await act(async () => {
    editor.update(
      () => {
        const selection = $createNodeSelection();
        selection.add(key);
        $setSelection(selection);
      },
      { discrete: true },
    );
    const event = new KeyboardEvent("keydown", { key: "Backspace", cancelable: true });
    editor.dispatchCommand(KEY_DOWN_COMMAND, event);
  });
};

const removeChipFromPreview = async (container: HTMLElement, name: string) => {
  const chip = container.querySelector(`[data-embed-kind='image'][title^="${name}"]`);
  if (chip === null) throw new Error(`The ${name} chip did not render.`);
  await act(async () => {
    chip.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
  await settle();
  const remove = [...document.querySelectorAll('[role="dialog"] button')].find(
    (button) => button.textContent === "Remove",
  );
  if (!(remove instanceof HTMLButtonElement)) throw new Error("The preview has no Remove button.");
  await act(async () => remove.click());
  await settle();
};

const send = async (container: HTMLElement) => {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
  if (button === null) throw new Error("Expected the send button.");
  await act(async () => button.click());
  await settle();
};

const savedDrafts = (): unknown => JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "[]");

describe("composer draft images", () => {
  test("a draft keeps its image chip in place across a full remount", async () => {
    const first = await mountComposer("thread:relaunch");
    await act(async () => first.composer.setDraft("Fix this layout", [SHOT]));
    await typeAtEnd(first.editor, "please");
    await unmount();

    expect(savedDrafts()).toEqual([
      {
        key: "thread:relaunch",
        text: "Fix this layout please",
        images: [
          { id: SHOT.id, name: SHOT.name, mimeType: SHOT.mimeType, sizeBytes: 2048, at: 15 },
        ],
      },
    ]);

    const second = await mountComposer("thread:relaunch");
    expect(readSegments(second.editor)).toEqual(["Fix this layout", "[shot.png]", " please"]);
    expect(
      second.container.querySelector(`img[src$="/api/attachments/${SHOT.id}"]`),
    ).not.toBeNull();

    await send(second.container);
    expect(second.submitted).toEqual([{ prompt: "Fix this layout please", attachments: [SHOT] }]);
    expect(deleted).toEqual([]);
  });

  test("a restored draft saves back unchanged", async () => {
    const first = await mountComposer("thread:stable");
    await act(async () => first.composer.setDraft("Before", [SHOT, LOGO]));
    await typeAtEnd(first.editor, "after");
    await unmount();
    const saved = savedDrafts();

    await mountComposer("thread:stable");
    await unmount();

    expect(savedDrafts()).toEqual(saved);
  });

  test("an older draft saved as text alone still loads", async () => {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify([{ key: "thread:old", text: "left over" }]));

    const { editor } = await mountComposer("thread:old");

    expect(readSegments(editor)).toEqual(["left over"]);
  });

  test("a draft whose image is gone shows a placeholder and still sends", async () => {
    const draft = {
      key: "thread:gone",
      text: "Old ",
      images: [{ ...SHOT, kind: undefined, at: 4 }],
    };
    localStorage.setItem(DRAFTS_KEY, JSON.stringify([draft]));
    const { container, submitted } = await mountComposer("thread:gone");
    const image = container.querySelector(`img[src$="/api/attachments/${SHOT.id}"]`);
    if (image === null) throw new Error("The restored chip has no image.");

    await act(async () => image.dispatchEvent(new Event("error")));
    await send(container);

    expect(container.querySelector("[data-embed-kind='image'] img")).toBeNull();
    expect(submitted).toEqual([{ prompt: "Old", attachments: [SHOT] }]);
  });

  test("an image-only draft is kept", async () => {
    const first = await mountComposer("thread:image-only");
    await act(async () => first.composer.setDraft("", [SHOT]));
    await unmount();

    const second = await mountComposer("thread:image-only");

    expect(readSegments(second.editor)).toEqual(["[shot.png]", " "]);
  });

  test("Backspace on a chip deletes its upload once the draft is sent", async () => {
    const { container, editor, composer, submitted } = await mountComposer("thread:backspace");
    await act(async () => composer.setDraft("Compare", [SHOT, LOGO]));
    await backspaceChip(editor, "shot.png");
    await settle();

    await send(container);

    expect(submitted).toEqual([{ prompt: "Compare", attachments: [LOGO] }]);
    expect(deleted).toEqual([SHOT.id]);
  });

  test("removing a chip from its preview deletes the upload when the composer closes", async () => {
    const { container, composer } = await mountComposer("thread:preview");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await removeChipFromPreview(container, "shot.png");
    expect(container.querySelector("[data-embed-kind='image']")).toBeNull();

    await unmount();

    expect(deleted).toEqual([SHOT.id]);
  });

  test("an undone chip removal keeps the upload", async () => {
    const { editor, composer } = await mountComposer("thread:undo");
    await act(async () => composer.setDraft("Look", [SHOT]));
    await backspaceChip(editor, "shot.png");
    await act(async () => {
      editor.dispatchCommand(UNDO_COMMAND, undefined);
    });
    expect(readSegments(editor)).toContain("[shot.png]");

    await unmount();

    expect(deleted).toEqual([]);
  });

  test("sending a message never deletes the images it sent", async () => {
    const { container, composer, submitted } = await mountComposer("thread:send");
    await act(async () => composer.setDraft("Ship it", [SHOT]));

    await send(container);
    await unmount();

    expect(submitted).toEqual([{ prompt: "Ship it", attachments: [SHOT] }]);
    expect(deleted).toEqual([]);
  });

  test("sending a prompt recalled with ArrowUp keeps the draft's hidden image", async () => {
    const { container, editor, composer, submitted } = await mountComposer("thread:recall");
    await typeAtEnd(editor, "earlier prompt");
    await send(container);
    await act(async () => composer.setDraft("Draft", [SHOT]));
    await act(async () => {
      const event = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true });
      editor.dispatchCommand(KEY_DOWN_COMMAND, event);
    });
    expect(readSegments(editor)).toEqual(["earlier prompt"]);

    await send(container);
    await unmount();

    expect(submitted.map(({ prompt }) => prompt)).toEqual(["earlier prompt", "earlier prompt"]);
    expect(deleted).toEqual([]);
  });

  test("switching drafts or closing the composer keeps saved images", async () => {
    const { editor, composer, switchTo } = await mountComposer("thread:a");
    await act(async () => composer.setDraft("Thread A", [SHOT]));

    await switchTo("thread:b");
    expect(readSegments(editor)).toEqual([]);
    await switchTo("thread:a");
    expect(readSegments(editor)).toEqual(["Thread A", "[shot.png]", " "]);
    await unmount();

    expect(deleted).toEqual([]);
  });
});
