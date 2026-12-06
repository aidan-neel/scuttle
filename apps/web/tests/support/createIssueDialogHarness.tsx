import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, mock } from "bun:test";
import type {
  Agent,
  AgentIssue,
  AgentIssueState,
  CreateIssueInput,
  UploadedAttachment,
} from "@scuttle/contracts";
import { type AgentId, AgentIssueId } from "@scuttle/shared/ids";
import { $getRoot, $getSelection, $isRangeSelection, type LexicalEditor } from "lexical";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { useOpenerReturnFocus } from "../../src/lib/openerReturnFocus.ts";
import { resetRenderModeCache } from "../../src/lib/renderMode.ts";
import { makeAgent, TEST_TIME } from "./workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type DialogModule = typeof import("../../src/components/issues/CreateIssueDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const EMBEDS = Bun.resolveSync("../../src/components/home/composerEmbeds.ts", import.meta.dir);
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

export const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });
export const ORLA = makeAgent("orla", "t-orla", { name: "Orla" });

export const createIssue = mock(
  async (agentId: AgentId, input: CreateIssueInput): Promise<AgentIssue> => ({
    id: AgentIssueId.make("issue-1"),
    agentId,
    key: "SIVI-1",
    title: input.title,
    description: input.description ?? "",
    state: input.state ?? "todo",
    priority: input.priority ?? "normal",
    assignee: input.assignee ?? { kind: "unassigned" },
    createdBy: "user",
    labels: input.labels ?? [],
    createdAt: TEST_TIME,
    updatedAt: TEST_TIME,
  }),
);
export const uploadImage = mock(async (file: File): Promise<UploadedAttachment> => ({
  id: "att-1",
  kind: "image",
  name: file.name,
  mimeType: file.type,
  sizeBytes: file.size,
  url: "/api/attachments/att-1",
}));
export const deleteImage = mock(async (_id: string) => undefined);

let originals: { workspace: object; router: object; embeds: object; isoLayoutEffect: object };
let client: ClientModule;
let motion: typeof import("motion/react");
let dialogModule: DialogModule;
let root: Root | null = null;

export function installCreateIssueDialogHarness() {
  beforeAll(async () => {
    originals = {
      workspace: { ...(await import(WORKSPACE)) },
      router: { ...(await import(ROUTER)) },
      embeds: { ...(await import(EMBEDS)) },
      isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
    };
    await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
    await mock.module(WORKSPACE, () => ({
      ...originals.workspace,
      useWorkspaceActions: () => ({ createIssue }),
    }));
    await mock.module(ROUTER, () => ({
      ...originals.router,
      useNavigate: () => () => Promise.resolve(),
    }));
    await mock.module(EMBEDS, () => ({
      ...originals.embeds,
      uploadImageAttachment: uploadImage,
      deleteImageAttachment: deleteImage,
    }));
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    client = await import("react-dom/client");
    motion = await import("motion/react");
    motion.MotionGlobalConfig.skipAnimations = true;
    dialogModule = await import("../../src/components/issues/CreateIssueDialog.tsx");
  });

  // Lexical loaded before this DOM existed, so an update outside an event it knows drops its own
  // selection; a `window.event` that never moves the caret keeps it, as in a real browser.
  beforeEach(() => {
    Object.defineProperty(window, "event", { value: new Event("focus"), configurable: true });
  });

  afterEach(async () => {
    Reflect.deleteProperty(window, "event");
    await act(async () => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    createIssue.mockClear();
    uploadImage.mockClear();
    deleteImage.mockClear();
  });

  afterAll(async () => {
    await mock.module(WORKSPACE, () => originals.workspace);
    await mock.module(ROUTER, () => originals.router);
    await mock.module(EMBEDS, () => originals.embeds);
    await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
    motion.MotionGlobalConfig.skipAnimations = false;
    resetRenderModeCache();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });
}

export interface PageProps {
  readonly defaultAgentId?: AgentId;
  readonly initialState?: AgentIssueState;
}

// Mirrors the issues page: the dialog stays mounted and the page only flips `open`.
function IssuesPage({ defaultAgentId, initialState = "todo" }: PageProps) {
  const [open, setOpen] = useState(false);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();
  const { CreateIssueDialog } = dialogModule;

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          rememberOpener(event.currentTarget);
          setOpen(true);
        }}
      >
        New issue
      </button>
      <CreateIssueDialog
        open={open}
        onOpenChange={setOpen}
        agents={[SIVI, ORLA] satisfies ReadonlyArray<Agent>}
        initialState={initialState}
        defaultAgentId={defaultAgentId}
        returnFocus={returnFocus}
      />
    </>
  );
}

export const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

export const renderPage = async (props: PageProps = {}) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<IssuesPage {...props} />);
  });
};

export const rerenderPage = (props: PageProps) =>
  act(async () => {
    root?.render(<IssuesPage {...props} />);
  });

export const issueDialog = () => document.querySelector('[role="dialog"]');

export const buttonNamed = (name: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name,
  ) ?? null;

export const click = async (name: string) => {
  const button = buttonNamed(name);
  if (button === null) throw new Error(`No ${name} button is on screen.`);
  await act(async () => button.click());
  await settle();
};

export const descriptionElement = () => document.querySelector('[aria-label="Description"]');

export const editorOf = (): LexicalEditor | null => {
  const editable = descriptionElement();
  const editor = editable === null ? undefined : Reflect.get(editable, "__lexicalEditor");
  return editor === undefined ? null : editor;
};

export const openDialog = async () => {
  await click("New issue");
  for (let tries = 0; tries < 20 && !editorOf(); tries++) await settle();
  if (issueDialog() === null) throw new Error("New issue did not open.");
};

export const titleInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Issue title"]');
  if (input === null) throw new Error("The title field is not on screen.");
  return input;
};

export const typeTitle = (text: string) =>
  act(async () => {
    const input = titleInput();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

export const typeDescription = (text: string) =>
  act(async () => {
    const editor = editorOf();
    if (editor === null) throw new Error("The description editor did not mount.");
    editor.update(
      () => {
        $getRoot().selectEnd();
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) throw new Error("The description has no caret.");
        selection.insertText(text);
      },
      { discrete: true },
    );
  });

export const attachImage = async () => {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Attach images"]');
  if (input === null) throw new Error("The image picker is not on screen.");
  const file = new File(["png"], "shot.png", { type: "image/png" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
};

export const descriptionText = () => descriptionElement()?.textContent ?? "";

export const imageChips = () => document.querySelectorAll('[data-embed-kind="image"]').length;

// happy-dom has no button activation behavior, so this clicks a focused button on an Enter
// keydown nobody prevented, as a browser does.
export const pressKey = async (target: Element, init: KeyboardEventInit) => {
  await act(async () => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    if (event.defaultPrevented || init.key !== "Enter") return;
    if (target instanceof HTMLButtonElement) target.click();
  });
  await settle();
};
