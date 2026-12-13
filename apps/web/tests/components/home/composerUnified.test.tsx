import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { QueuedTurn } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { COMPOSER_SHELF } from "../../../src/components/home/ComposerBottomBar.tsx";
import { COMPOSER_ACTION_SIZE } from "../../../src/components/home/ComposerSendControls.tsx";
import { QueuedTurnsTray } from "../../../src/components/home/QueuedTurnsTray.tsx";
import { ComposerVoiceButton } from "../../../src/components/speech/ComposerVoiceButton.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { ComposerVoice } from "../../../src/speech/useComposerVoice.ts";
import { createTestVoiceController, READY_SPEECH_STATUS } from "../../support/voiceFixtures.ts";

type ClientModule = typeof import("react-dom/client");

const AT = "2026-12-04T00:00:00.000Z";
const source = (path: string) => Bun.file(new URL(`../../../src/${path}`, import.meta.url)).text();
const composerSurface = await source("components/home/ComposerSurface.tsx");
const composerEditorField = await source("components/home/ComposerEditorField.tsx");
const threadRoute = await source("components/thread/ThreadView.tsx");
const agentConversation = await source("components/agents/AgentConversation.tsx");
const homeRoute = await source("routes/index.tsx");
const noop = () => undefined;

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register({ settings: { device: { prefersReducedMotion: "reduce" } } });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  return container;
};

const classesOf = (element: Element | null) => {
  if (element === null) throw new Error("Expected an element");
  return element.getAttribute("class")?.split(/\s+/) ?? [];
};

const composerVoice = (): ComposerVoice => {
  const controller = createTestVoiceController({});
  return {
    targetId: "composer",
    voice: {
      controller,
      snapshot: { ...controller.getSnapshot(), status: READY_SPEECH_STATUS },
    },
    focusEditor: noop,
    mine: false,
    dictating: false,
    interceptSubmit: () => false,
  };
};

describe("composer voice control", () => {
  test("is the microphone button alone, with no chevron menu beside it", async () => {
    const container = await mount(<ComposerVoiceButton composerVoice={composerVoice()} />);
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Dictate"]);
    expect(container.querySelector('[aria-label^="Microphone:"]')).toBeNull();
    expect(container.querySelector('[aria-haspopup="menu"]')).toBeNull();
    expect(classesOf(buttons[0] ?? null)).toContain(COMPOSER_ACTION_SIZE);
  });

  test("the microphone menu component is gone from the source tree", async () => {
    const menu = Bun.file(
      new URL("../../../src/components/speech/MicrophoneMenu.tsx", import.meta.url),
    );
    expect(await menu.exists()).toBe(false);
  });
});

describe("composer layouts", () => {
  test("a full composer keeps the draft on its own row above the actions", () => {
    expect(composerEditorField).toContain("min-h-[4.3125rem] pt-[0.9375rem] pb-1.5");
    expect(composerEditorField).toMatch(
      /"relative min-w-0 basis-full", compact && COMPOSER_INLINE/,
    );
  });

  const composerOf = (mountSite: string) => mountSite.match(/<Composer\n[\s\S]*?\/>/)?.[0] ?? "";

  test("thread and bot composers use the compact one-row variant", () => {
    for (const mountSite of [threadRoute, agentConversation]) {
      const composer = composerOf(mountSite);
      expect(composer).toContain("question={");
      expect(composer).toMatch(/^\s*compact$/m);
    }
  });

  test("the new-thread composer keeps the spacious two-row hero", () => {
    const composer = composerOf(homeRoute);
    expect(composer).not.toBe("");
    expect(composer).not.toMatch(/\bcompact\b/);
  });

  test("a pending question replaces the draft editor without unmounting it", () => {
    expect(composerSurface).toContain("hidden={takenOver && !bodyLeaving}");
    expect(composerSurface).toContain("inert={takenOver}");
    expect(composerSurface.indexOf("{takeover}")).toBeLessThan(
      composerSurface.indexOf("data-composer-body"),
    );
  });
});

describe("composer caret", () => {
  test("the draft editor stays off its own compositing layer, so WebKit paints its caret", () => {
    const editable = composerEditorField.match(/<ContentEditable\n[\s\S]*?\/>/)?.[0] ?? "";
    expect(editable).toContain("data-composer-input");
    expect(editable).toContain("caret-fg");
    expect(editable).not.toMatch(/will-change|transform-gpu|translate-z/);
  });
});

describe("shared tray and drawer inset", () => {
  const queued: QueuedTurn = {
    id: "q1",
    threadId: ThreadId.make("thread-1"),
    prompt: "Then check the hover state",
    position: 1,
    status: "queued",
    createdAt: AT,
    updatedAt: AT,
  };

  test("the shelf steps in 16px a side", () => {
    expect(COMPOSER_SHELF.split(" ")).toContain("mx-4");
  });

  test("the queued tray docks on the same shelf, with the number and text lanes fixed", async () => {
    const container = await mount(
      <QueuedTurnsTray
        items={[queued]}
        running
        editingId={null}
        busyId={null}
        onSteerNow={noop}
        onEdit={noop}
        onCancelEdit={noop}
        onRemove={noop}
      />,
    );
    const tray = container.querySelector('[aria-label="Queued messages"]');
    expect(classesOf(tray)).toEqual(expect.arrayContaining(COMPOSER_SHELF.split(" ")));
    expect(classesOf(tray)).toContain("rounded-t-[0.625rem]");
    expect(classesOf(container.querySelector("header"))).toContain("pl-[0.4375rem]");
    const row = container.querySelector("li > div");
    expect(classesOf(row)).toContain("pl-[0.4375rem]");
    expect(classesOf(row?.querySelector("span") ?? null)).toContain("w-[1.125rem]");
  });
});
