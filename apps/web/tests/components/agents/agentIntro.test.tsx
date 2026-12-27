import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ComponentProps } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type AgentIntroModule = typeof import("../../../src/components/agents/AgentIntro.tsx");
type IntroProps = ComponentProps<AgentIntroModule["AgentIntro"]>;

const PURPOSE = "Keeps the release train moving.";

let client: ClientModule;
let motion: MotionModule;
let intro: AgentIntroModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  intro = await import("../../../src/components/agents/AgentIntro.tsx");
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

const noop = () => undefined;
const ready = (busy = false): IntroProps["introduce"] => ({
  kind: "ready",
  busy,
  onIntroduce: noop,
});
const hidden: IntroProps["introduce"] = { kind: "hidden" };

const setReducedMotion = (reduced: boolean) => {
  motion.hasReducedMotionListener.current = true;
  motion.prefersReducedMotion.current = reduced;
};

const show = async (props: IntroProps) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const target = root;
  await act(async () => target.render(<intro.AgentIntro {...props} />));
};

const leaving = () => document.querySelector<HTMLElement>("[data-leaving]");

// happy-dom lays nothing out, and a box with no height is removed without an exit.
const layOut = () => {
  const measured = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 380, 118);
  return () => {
    Element.prototype.getBoundingClientRect = measured;
  };
};

describe("AgentIntro", () => {
  test("Introduce stays in the Tab order with a rounded focus ring", async () => {
    await show({ purpose: "", introduce: ready() });

    const button = document.querySelector("button");
    expect(button?.textContent).toBe("Introduce");
    expect(button?.getAttribute("tabindex")).toBe("0");
    expect(button?.className).toContain("rounded-sm");
    expect(button?.className).toContain("focus-visible:shadow-focus");
  });

  test("the purpose and a busy Introduce leave together in one inert box", async () => {
    setReducedMotion(false);
    const restore = layOut();
    try {
      await show({ purpose: PURPOSE, introduce: ready(true) });
      expect(leaving()).toBeNull();
      await show({ purpose: PURPOSE, introduce: hidden });

      expect(document.querySelectorAll("[data-leaving]")).toHaveLength(1);
      expect(leaving()?.inert).toBe(true);
      expect(leaving()?.querySelector("p")?.textContent).toBe(PURPOSE);
      expect(leaving()?.querySelector("button")?.disabled).toBe(true);
      expect(leaving()?.querySelector('[aria-label="Starting introduction"]')).not.toBeNull();
    } finally {
      restore();
    }
  });

  test("an agent that already has turns mounts nothing to animate", async () => {
    setReducedMotion(false);
    await show({ purpose: PURPOSE, introduce: hidden });

    expect(document.body.textContent).toBe("");
    expect(leaving()).toBeNull();
  });

  test("reduced motion drops both in the commit that hides them", async () => {
    setReducedMotion(true);
    await show({ purpose: PURPOSE, introduce: ready() });
    expect(document.body.textContent).toContain(PURPOSE);
    await show({ purpose: PURPOSE, introduce: hidden });

    expect(document.body.textContent).toBe("");
    expect(leaving()).toBeNull();
  });
});
