import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type InlineMotionModule = typeof import("../../../src/components/agents/InlineMotion.tsx");

let client: ClientModule;
let motion: MotionModule;
let inline: InlineMotionModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  inline = await import("../../../src/components/agents/InlineMotion.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  motion.hasReducedMotionListener.current = false;
  motion.prefersReducedMotion.current = null;
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const show = async (when: boolean) => {
  await act(async () =>
    root?.render(
      <inline.InlineShow when={when}>
        <span>chevron</span>
      </inline.InlineShow>,
    ),
  );
  return {
    text: document.body.textContent ?? "",
    leaving: document.querySelector("[data-leaving]"),
  };
};

describe("InlineShow", () => {
  test("under reduced motion hides its run in the commit, with no leaving copy", async () => {
    motion.hasReducedMotionListener.current = true;
    motion.prefersReducedMotion.current = true;
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
    await show(true);

    const hidden = await show(false);

    expect(hidden.leaving).toBeNull();
    expect(hidden.text).not.toContain("chevron");
  });

  test("with motion lets its run leave through a width reveal", async () => {
    motion.hasReducedMotionListener.current = true;
    motion.prefersReducedMotion.current = false;
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
    await show(true);

    const hidden = await show(false);

    expect(hidden.leaving).not.toBeNull();
  });
});
