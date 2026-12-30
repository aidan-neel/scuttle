import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type {
  RewindThreadResult,
  ThreadAttachment,
  ThreadCheckpoint,
  ThreadDetail,
} from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import type { ComposerHandle } from "../../../src/components/home/Composer.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeThread, makeTurn } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type SurfaceModule = typeof import("../../../src/components/home/ComposerSurface.tsx");
type PluginsModule = typeof import("../../../src/components/home/ComposerLexicalPlugins.tsx");
type RewindModule = typeof import("../../../src/components/thread/RewindDialog.tsx");
type Submitted = { readonly prompt: string; readonly attachments: ReadonlyArray<ThreadAttachment> };

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const THREAD = "rewind-thread";
const IMAGE = {
  id: "0b5c7d1e-8f2a-4c3b-9d4e-5f6a7b8c9d0e",
  kind: "image",
  name: "shot.png",
  mimeType: "image/png",
  sizeBytes: 2048,
} as const satisfies ThreadAttachment;

const CHECKPOINT: ThreadCheckpoint = {
  id: "cp-0",
  threadId: ThreadId.make(THREAD),
  ordinal: 0,
  ref: "refs/scuttle/cp-0",
  commitOid: "oid-0",
  filesChanged: 0,
  insertions: 0,
  deletions: 0,
  createdAt: "2026-12-04T00:00:00.000Z",
};

const detail: ThreadDetail = {
  thread: makeThread(THREAD),
  turns: [makeTurn(THREAD, "t1", { status: "completed", attachments: [IMAGE] })],
  checkpoints: [CHECKPOINT],
};

let rewound: RewindThreadResult;
let originalWorkspace: object;
let client: ClientModule;
let surface: SurfaceModule;
let plugins: PluginsModule;
let rewind: RewindModule;
let root: Root | null = null;

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  const state = createInitialWorkspaceState();
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: typeof state) => T) => selector(state),
    useWorkspaceActions: () => ({
      rewindThread: async () => rewound,
      getRewindPreflight: async () => ({
        checkoutSharedWith: null,
        workingTreeDiff: { filesChanged: 0, insertions: 0, deletions: 0 },
        hasUncheckpointedEdits: false,
      }),
    }),
  }));
  GlobalRegistrator.register({ url: "http://scuttle.test/" });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  surface = await import("../../../src/components/home/ComposerSurface.tsx");
  plugins = await import("../../../src/components/home/ComposerLexicalPlugins.tsx");
  rewind = await import("../../../src/components/thread/RewindDialog.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const rewindFirstTurn = async (restoredPrompt: string) => {
  rewound = {
    thread: detail.thread,
    turns: [],
    checkpoints: [CHECKPOINT],
    restoredPrompt,
    restoredAttachments: [IMAGE],
    filesRestored: false,
  };
  const composerRef = createRef<ComposerHandle>();
  const submitted: Submitted[] = [];
  let flow: ReturnType<RewindModule["useRewindFlow"]> | null = null;

  function Harness() {
    flow = rewind.useRewindFlow({ detail, composerRef });
    return (
      <LexicalComposer initialConfig={plugins.COMPOSER_EDITOR_CONFIG}>
        <surface.ComposerSurface
          ref={composerRef}
          draftKey={`rewind-${restoredPrompt}`}
          slash={null}
          tray={{ kind: "beneath", bar: null }}
          onSubmit={(payload) => {
            submitted.push(payload);
          }}
        />
      </LexicalComposer>
    );
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  await act(async () => flow?.requestRewind(TurnId.make("t1")));
  await act(async () => flow?.dialog.onConfirm(false));

  return { container, submitted };
};

const send = async (container: HTMLElement) => {
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
  if (button === null) throw new Error("Expected the send button");
  await act(async () => button.click());
};

const imageChipAt = (at: number) => ({
  start: at,
  end: at,
  chip: { kind: "image", attachment: 0 },
});

describe("rewinding to before a turn with an image", () => {
  test("puts the prompt and the image chip back so a resend sends both", async () => {
    const { container, submitted } = await rewindFirstTurn("Fix this layout");

    const chip = container.querySelector<HTMLImageElement>(
      `img[src$="/api/attachments/${IMAGE.id}?cover=24x24"]`,
    );
    expect(chip).not.toBeNull();
    expect(container.textContent).toContain("Fix this layout");

    await send(container);
    expect(submitted).toMatchObject([
      { prompt: "Fix this layout", attachments: [IMAGE], promptChips: [imageChipAt(15)] },
    ]);
  });

  test("restores an attachment-only turn as a sendable image chip", async () => {
    const { container, submitted } = await rewindFirstTurn("");

    expect(
      container.querySelector(`img[src$="/api/attachments/${IMAGE.id}?cover=24x24"]`),
    ).not.toBeNull();

    await send(container);
    expect(submitted).toMatchObject([
      { prompt: "", attachments: [IMAGE], promptChips: [imageChipAt(0)] },
    ]);
  });
});
