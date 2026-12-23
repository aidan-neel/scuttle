import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { EditorRefPlugin } from "@lexical/react/LexicalEditorRefPlugin";
import { afterAll, afterEach, beforeAll, beforeEach, mock } from "bun:test";
import type { PromptChipSpan, ThreadAttachment, UploadedAttachment } from "@scuttle/contracts";
import {
  $createNodeSelection,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
} from "lexical";
import { act, createRef, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ComposerHandle } from "../../src/components/home/Composer.tsx";
import type { ComposerEmbed } from "../../src/components/home/composerEmbeds.ts";
import { resetRenderModeCache } from "../../src/lib/renderMode.ts";
import { createInitialWorkspaceState } from "../../src/lib/workspaceReducer.ts";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type SurfaceModule = typeof import("../../src/components/home/ComposerSurface.tsx");
type PluginsModule = typeof import("../../src/components/home/ComposerLexicalPlugins.tsx");
type Submitted = {
  readonly prompt: string;
  readonly attachments: ReadonlyArray<ThreadAttachment>;
  readonly promptChips: ReadonlyArray<PromptChipSpan>;
};

export interface FetchCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

export const PAGE_ORIGIN = "http://scuttle.test";
export const DRAFTS_KEY = "scuttle.composerDrafts.v1";

const WORKSPACE = Bun.resolveSync("../../src/lib/workspace.tsx", import.meta.dir);
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const uploadedFrom = async (body: BodyInit | null | undefined): Promise<UploadedAttachment> => {
  const file = body instanceof FormData ? body.get("file") : null;
  if (!(file instanceof File)) throw new Error("The upload had no file.");
  const id = crypto.randomUUID();

  return {
    id,
    kind: "image",
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    url: `/api/attachments/${id}`,
  };
};

/** Mounts the real composer in happy-dom with a fake attachments API and records what it sends. */
export function setupComposerHarness() {
  let originalWorkspace: object;
  let isoLayoutEffect: object;
  let client: ClientModule;
  let motion: MotionModule;
  let surface: SurfaceModule;
  let plugins: PluginsModule;
  let realFetch: typeof fetch;
  let root: Root | null = null;
  const calls: FetchCall[] = [];
  const deleted: string[] = [];
  const uploads: UploadedAttachment[] = [];
  let serverGone = false;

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
    GlobalRegistrator.register({ url: `${PAGE_ORIGIN}/` });
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    realFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        if (serverGone) throw new TypeError("Failed to fetch");
        const id = url.split("/api/attachments/")[1];
        if (init?.method === "DELETE" && id !== undefined) deleted.push(decodeURIComponent(id));
        if (init?.method === "POST" && url.endsWith("/api/attachments")) {
          const uploaded = await uploadedFrom(init.body);
          uploads.push(uploaded);
          return Response.json(uploaded);
        }

        return new Response(null, { status: 204 });
      },
      { preconnect: realFetch.preconnect },
    );
    client = await import("react-dom/client");
    motion = await import("motion/react");
    motion.MotionGlobalConfig.skipAnimations = true;
    surface = await import("../../src/components/home/ComposerSurface.tsx");
    plugins = await import("../../src/components/home/ComposerLexicalPlugins.tsx");
  });

  beforeEach(() => {
    calls.length = 0;
    deleted.length = 0;
    uploads.length = 0;
    serverGone = false;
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

  async function mountComposer(
    draftKey: string,
    options: {
      readonly adoptDraftKey?: string;
      readonly onInteractionModeChange?: (mode: "default" | "plan") => void;
      readonly onSubmit?: () => Promise<{ readonly kind: "failed" } | void>;
    } = {},
  ) {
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
              {...(options.adoptDraftKey === undefined
                ? {}
                : { adoptDraftKey: options.adoptDraftKey })}
              slash={null}
              tray={{ kind: "beneath", bar: null }}
              onInteractionModeChange={options.onInteractionModeChange}
              onSubmit={(payload) => {
                submitted.push(payload);
                return options.onSubmit?.();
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

  const insertEmbedsAtEnd = (editor: LexicalEditor, embeds: ReadonlyArray<ComposerEmbed>) =>
    act(async () => {
      editor.update(
        () => {
          $getRoot().selectEnd();
          plugins.$insertEmbedsAtSelection(embeds);
        },
        { discrete: true },
      );
    });

  const readChips = (editor: LexicalEditor) => editor.read(() => plugins.$readSnapshot().segments);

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

  const findChip = (container: HTMLElement, name: string) => {
    const chip = container.querySelector(`[data-embed-kind='image'][title^="${name}"]`);
    if (chip === null) throw new Error(`The ${name} chip did not render.`);

    return chip;
  };

  const openPreview = async (container: HTMLElement, name: string) => {
    const chip = findChip(container, name);
    await act(async () => {
      chip.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    });
    const deadline = Date.now() + 2_000;
    while (document.querySelector('[role="dialog"]') === null && Date.now() < deadline)
      await settle();
    if (document.querySelector('[role="dialog"]') === null)
      throw new Error(`The ${name} preview did not open.`);
  };

  const removeChipFromPreview = async (container: HTMLElement, name: string) => {
    await openPreview(container, name);
    const remove = [...document.querySelectorAll('[role="dialog"] button')].find(
      (button) => button.textContent === "Remove",
    );
    if (!(remove instanceof HTMLButtonElement))
      throw new Error("The preview has no Remove button.");
    await act(async () => remove.click());
    await settle();
  };

  const pickFiles = async (container: HTMLElement, files: ReadonlyArray<File>) => {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("The composer has no file input.");
    Object.defineProperty(input, "files", { value: files, configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
  };

  const send = async (container: HTMLElement) => {
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
    if (button === null) throw new Error("Expected the send button.");
    await act(async () => button.click());
    await settle();
  };

  const stopServer = (gone: boolean) => {
    serverGone = gone;
  };

  const savedDrafts = (): unknown => JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "[]");

  return {
    calls,
    deleted,
    uploads,
    settle,
    mountComposer,
    unmount,
    readSegments,
    readChips,
    typeAtEnd,
    insertEmbedsAtEnd,
    findChip,
    openPreview,
    backspaceChip,
    removeChipFromPreview,
    pickFiles,
    send,
    stopServer,
    savedDrafts,
  };
}
