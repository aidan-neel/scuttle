import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type WaitingLineModule = typeof import("../../../src/components/thread/WaitingLine.tsx");

const COMPOSER_ID = "composer-t1";
const WAITING = { running: [], asking: [] };

let client: ClientModule;
let WaitingLine: WaitingLineModule["WaitingLine"];
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  ({ WaitingLine } = await import("../../../src/components/thread/WaitingLine.tsx"));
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

const renderDock = async (waiting: boolean) => {
  await act(async () =>
    root?.render(
      waiting ? (
        <WaitingLine waiting={WAITING} returnFocusId={COMPOSER_ID} onStop={() => undefined} />
      ) : null,
    ),
  );
  await settle();
};

const mount = async () => {
  const composer = document.createElement("div");
  composer.id = COMPOSER_ID;
  composer.tabIndex = -1;
  const field = document.createElement("input");
  const container = document.createElement("div");
  document.body.append(composer, field, container);
  root = client.createRoot(container);
  await renderDock(true);

  const stop = document.querySelector<HTMLButtonElement>('button[aria-label="Stop all workers"]');
  if (stop === null) throw new Error("Expected the Stop all button to render");

  return { composer, field, stop };
};

describe("Stop all focus return", () => {
  test("focus moves to the composer when a focused Stop all unmounts", async () => {
    const { composer, stop } = await mount();
    stop.focus();
    await renderDock(false);

    expect(document.activeElement === composer).toBe(true);
  });

  test("a focused Stop all keeps focus while the dock rerenders", async () => {
    const { stop } = await mount();
    stop.focus();
    await renderDock(true);

    expect(document.activeElement === stop).toBe(true);
  });

  test("focus stays put when Stop all unmounts without holding focus", async () => {
    const { field } = await mount();
    field.focus();
    await renderDock(false);

    expect(document.activeElement === field).toBe(true);
  });
});
