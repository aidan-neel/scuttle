import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { ComposerVoiceButton } from "../../../src/components/speech/ComposerVoiceButton.tsx";
import { COMPOSER_ICON_CONTROL } from "../../../src/components/ui/composerControl.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { composerVoiceFixture } from "../../support/composerVoiceFixture.ts";

type ClientModule = typeof import("react-dom/client");

const source = (path: string) => Bun.file(new URL(`../../../src/${path}`, import.meta.url)).text();
const composerSurface = await source("components/home/ComposerSurface.tsx");
const composerEditorField = await source("components/home/ComposerEditorField.tsx");
const threadRoute = await source("components/thread/ThreadView.tsx");
const agentConversation = await source("components/agents/AgentConversation.tsx");
const homeRoute = await source("routes/index.tsx");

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

describe("composer voice control", () => {
  test("is the microphone button alone, with no chevron menu beside it", async () => {
    const container = await mount(<ComposerVoiceButton composerVoice={composerVoiceFixture()} />);
    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Dictate"]);
    expect(container.querySelector('[aria-label^="Microphone:"]')).toBeNull();
    expect(container.querySelector('[aria-haspopup="menu"]')).toBeNull();
    expect(classesOf(buttons[0] ?? null)).toEqual(
      expect.arrayContaining(COMPOSER_ICON_CONTROL.split(" ")),
    );
  });

  test("the microphone menu component is gone from the source tree", async () => {
    const menu = Bun.file(
      new URL("../../../src/components/speech/MicrophoneMenu.tsx", import.meta.url),
    );
    expect(await menu.exists()).toBe(false);
  });
});

describe("composer layouts", () => {
  const composerOf = (mountSite: string) => mountSite.match(/<Composer\n[\s\S]*?\/>/)?.[0] ?? "";

  test("home, thread, and bot composers share one layout with no size variant", () => {
    for (const mountSite of [homeRoute, threadRoute, agentConversation]) {
      const composer = composerOf(mountSite);
      expect(composer).not.toBe("");
      expect(composer).not.toMatch(/\bcompact\b/);
    }
  });

  test("an empty draft is 44px tall and grows from there", () => {
    expect(composerEditorField).toMatch(/inline: "min-h-11 /);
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
