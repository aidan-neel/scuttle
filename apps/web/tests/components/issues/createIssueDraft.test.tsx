import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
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
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeAgent, TEST_TIME } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type DialogModule = typeof import("../../../src/components/issues/CreateIssueDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const EMBEDS = Bun.resolveSync("../../../src/components/home/composerEmbeds.ts", import.meta.dir);
// Base UI picks its layout-effect hook when first imported; another test file may have loaded it without a DOM.
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const SIVI = makeAgent("sivi", "t-sivi", { name: "Sivi" });
const ORLA = makeAgent("orla", "t-orla", { name: "Orla" });

const createIssue = mock(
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
const uploadImage = mock(async (file: File): Promise<UploadedAttachment> => ({
  id: "att-1",
  kind: "image",
  name: file.name,
  mimeType: file.type,
  sizeBytes: file.size,
  url: "/api/attachments/att-1",
}));
const deleteImage = mock(async (_id: string) => undefined);

let originals: { workspace: object; router: object; embeds: object; isoLayoutEffect: object };
let client: ClientModule;
let motion: typeof import("motion/react");
let dialogModule: DialogModule;
let root: Root | null = null;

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
  dialogModule = await import("../../../src/components/issues/CreateIssueDialog.tsx");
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

interface PageProps {
  readonly defaultAgentId?: AgentId;
  readonly initialState?: AgentIssueState;
}

// Mirrors the issues page: the dialog stays mounted and the page only flips `open`.
function IssuesPage({ defaultAgentId, initialState = "todo" }: PageProps) {
  const [open, setOpen] = useState(false);
  const { CreateIssueDialog } = dialogModule;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        New issue
      </button>
      <CreateIssueDialog
        open={open}
        onOpenChange={setOpen}
        agents={[SIVI, ORLA] satisfies ReadonlyArray<Agent>}
        initialState={initialState}
        defaultAgentId={defaultAgentId}
      />
    </>
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const renderPage = async (props: PageProps = {}) => {
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<IssuesPage {...props} />);
  });
};

const rerenderPage = (props: PageProps) =>
  act(async () => {
    root?.render(<IssuesPage {...props} />);
  });

const issueDialog = () => document.querySelector('[role="dialog"]');

const buttonNamed = (name: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name,
  ) ?? null;

const click = async (name: string) => {
  const button = buttonNamed(name);
  if (button === null) throw new Error(`No ${name} button is on screen.`);
  await act(async () => button.click());
  await settle();
};

const openDialog = async () => {
  await click("New issue");
  for (let tries = 0; tries < 20 && !editorOf(); tries++) await settle();
  if (issueDialog() === null) throw new Error("New issue did not open.");
};

const titleInput = () => {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Issue title"]');
  if (input === null) throw new Error("The title field is not on screen.");
  return input;
};

const descriptionElement = () => document.querySelector('[aria-label="Description"]');

const editorOf = (): LexicalEditor | null => {
  const editable = descriptionElement();
  const editor = editable === null ? undefined : Reflect.get(editable, "__lexicalEditor");
  return editor === undefined ? null : editor;
};

const typeTitle = (text: string) =>
  act(async () => {
    const input = titleInput();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const typeDescription = (text: string) =>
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

const attachImage = async () => {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Attach images"]');
  if (input === null) throw new Error("The image picker is not on screen.");
  const file = new File(["png"], "shot.png", { type: "image/png" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
};

const descriptionText = () => descriptionElement()?.textContent ?? "";

const imageChips = () => document.querySelectorAll('[data-embed-kind="image"]').length;

const pressEscape = async (target: Element) => {
  await act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  await settle();
};

const clickBackdrop = async () => {
  const backdrop = document.querySelector(".scrim-backdrop");
  if (backdrop === null) throw new Error("The backdrop is not on screen.");
  await act(async () => {
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const init = { bubbles: true, cancelable: true, button: 0 };
      backdrop.dispatchEvent(
        type.startsWith("pointer")
          ? new PointerEvent(type, { ...init, pointerType: "mouse" })
          : new MouseEvent(type, init),
      );
    }
  });
  await settle();
};

const fillDraft = async () => {
  await typeTitle("Crash on launch");
  await typeDescription("Steps to reproduce\nOpen the app");
  await attachImage();
};

const expectDraftKept = () => {
  expect(titleInput().value).toBe("Crash on launch");
  expect(descriptionText()).toContain("Steps to reproduce");
  expect(descriptionText()).toContain("Open the app");
  expect(imageChips()).toBe(1);
};

const closers: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  [
    "Escape",
    async () => {
      const popup = issueDialog();
      if (popup === null) throw new Error("New issue is not open.");
      await pressEscape(popup);
    },
  ],
  ["a backdrop click", clickBackdrop],
  ["the close button", () => click("Close")],
];

describe("New issue draft", () => {
  test.each(closers)(
    "closing with %s keeps the whole draft for the next open",
    async (_, close) => {
      await renderPage();
      await openDialog();
      await fillDraft();
      expect(uploadImage).toHaveBeenCalledTimes(1);

      await close();
      expect(issueDialog()).toBeNull();

      await openDialog();
      expectDraftKept();
      expect(document.activeElement).toBe(titleInput());
      expect(deleteImage).not.toHaveBeenCalled();
    },
  );

  test("a kept draft keeps its own bot and column when reopened from another bot", async () => {
    await renderPage({ defaultAgentId: SIVI.id });
    await openDialog();
    await typeTitle("Crash on launch");
    await pressEscape(titleInput());

    await rerenderPage({ defaultAgentId: ORLA.id, initialState: "done" });
    await openDialog();

    expect(titleInput().value).toBe("Crash on launch");
    expect(issueDialog()?.textContent).toContain("Sivi");
    expect(issueDialog()?.textContent).toContain("Todo");
  });

  test("picking a bot alone counts as a draft and survives Escape", async () => {
    await renderPage({ defaultAgentId: SIVI.id });
    await openDialog();
    const trigger = issueDialog()?.querySelector("button[aria-haspopup]");
    if (!trigger) throw new Error("The bot picker is not on screen.");
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    await settle();
    const orla = [...document.querySelectorAll('[role="menuitem"]')].find((item) =>
      item.textContent?.includes("Orla"),
    );
    if (!(orla instanceof HTMLElement)) throw new Error("The bot menu did not open.");
    await act(async () => orla.click());
    await settle();
    expect(buttonNamed("Discard")).not.toBeNull();

    await pressEscape(titleInput());
    await openDialog();

    expect(issueDialog()?.textContent).toContain("Orla");
    expect(buttonNamed("Discard")).not.toBeNull();
  });

  test("Escape waits while the issue is being created, so a late reply cannot wipe a reopened draft", async () => {
    let finish: () => void = () => undefined;
    createIssue.mockImplementationOnce(async (agentId, input) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return {
        id: AgentIssueId.make("issue-2"),
        agentId,
        key: "SIVI-2",
        title: input.title,
        description: "",
        state: "todo",
        priority: "normal",
        assignee: { kind: "unassigned" },
        createdBy: "user",
        labels: [],
        createdAt: TEST_TIME,
        updatedAt: TEST_TIME,
      };
    });
    await renderPage();
    await openDialog();
    await typeTitle("Slow create");
    await click("Create issue");

    await pressEscape(titleInput());
    expect(issueDialog()).not.toBeNull();

    await act(async () => finish());
    await settle();
    expect(issueDialog()).toBeNull();
    await openDialog();
    expect(titleInput().value).toBe("");
  });

  test("Escape in the image preview closes only the preview and keeps the draft", async () => {
    await renderPage();
    await openDialog();
    await fillDraft();
    const chip = document.querySelector('[data-embed-kind="image"]');
    if (chip === null) throw new Error("The image chip did not render.");
    await act(async () => chip.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await settle();
    const dialogs = document.querySelectorAll('[role="dialog"]');
    expect(dialogs.length).toBe(2);

    await pressEscape(dialogs[dialogs.length - 1]!);

    expect(document.querySelectorAll('[role="dialog"]').length).toBe(1);
    expectDraftKept();
  });

  test("creating the issue clears the draft so the next New issue opens empty", async () => {
    await renderPage();
    await openDialog();
    await fillDraft();

    await click("Create issue");

    expect(createIssue).toHaveBeenCalledTimes(1);
    expect(createIssue.mock.calls[0]?.[1]).toMatchObject({
      title: "Crash on launch",
      attachmentIds: ["att-1"],
    });
    expect(issueDialog()).toBeNull();

    await openDialog();
    expect(titleInput().value).toBe("");
    expect(descriptionText()).toBe("");
    expect(imageChips()).toBe(0);
    expect(buttonNamed("Discard")).toBeNull();
    expect(deleteImage).not.toHaveBeenCalled();
  });

  test("Discard throws the draft and its uploads away, and the next open is empty", async () => {
    await renderPage();
    await openDialog();
    await fillDraft();

    await click("Discard");

    expect(issueDialog()).toBeNull();
    expect(deleteImage).toHaveBeenCalledWith("att-1");

    await openDialog();
    expect(titleInput().value).toBe("");
    expect(descriptionText()).toBe("");
    expect(imageChips()).toBe(0);
    expect(createIssue).not.toHaveBeenCalled();
  });

  test("an untouched form closes with Escape and reopens fresh for the current bot and column", async () => {
    await renderPage({ defaultAgentId: SIVI.id });
    await openDialog();
    expect(buttonNamed("Discard")).toBeNull();

    await pressEscape(titleInput());
    expect(issueDialog()).toBeNull();

    await rerenderPage({ defaultAgentId: ORLA.id, initialState: "done" });
    await openDialog();

    expect(titleInput().value).toBe("");
    expect(issueDialog()?.textContent).toContain("Orla");
    expect(issueDialog()?.textContent).toContain("Done");
    expect(buttonNamed("Discard")).toBeNull();
  });
});
