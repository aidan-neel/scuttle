import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { type RingStatus, StatusRing } from "../../../src/components/ui/StatusRing.tsx";
import { initRenderMode, resetRenderModeCache } from "../../../src/lib/renderMode.ts";

const STILL: ReadonlyArray<RingStatus> = ["queued", "needs-input", "ready", "failed", "done"];

let root: Root;
let host: HTMLElement;
let hardware = true;

const ring = () => host.querySelector("svg");
const spins = () => ring()?.classList.contains("animate-spinner");
const render = (status: RingStatus, text = "", still = false) =>
  act(async () =>
    root.render(
      <span>
        <StatusRing status={status} label="" still={still} />
        {text}
      </span>,
    ),
  );

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  Reflect.set(HTMLCanvasElement.prototype, "getContext", () =>
    hardware ? { getExtension: () => null } : null,
  );
});

beforeEach(async () => {
  hardware = true;
  resetRenderModeCache();
  const { createRoot } = await import("react-dom/client");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetRenderModeCache();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

test("only the working ring spins, and not under reduced motion", async () => {
  initRenderMode();
  await render("working");
  expect(spins()).toBe(true);
  expect(ring()?.classList.contains("motion-reduce:animate-none")).toBe(true);

  for (const status of STILL) {
    await render(status);
    expect(spins()).toBe(false);
  }
});

test("new text beside the ring keeps the same spinning element", async () => {
  initRenderMode();
  await render("working", "Reading files");
  const before = ring();
  const className = before?.getAttribute("class");
  await render("working", "Running tests");

  expect(ring()).toBe(before);
  expect(ring()?.getAttribute("class")).toBe(className ?? null);
});

test("a heading ring and a software renderer stay still", async () => {
  initRenderMode();
  await render("working", "", true);
  expect(spins()).toBe(false);

  hardware = false;
  resetRenderModeCache();
  initRenderMode();
  await render("working");
  expect(spins()).toBe(false);
});
