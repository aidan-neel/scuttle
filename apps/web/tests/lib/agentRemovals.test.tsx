import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { startAgentRemoval, useGoneAgentIds } from "../../src/lib/agentRemovals.ts";
import { resetRenderModeCache } from "../../src/lib/renderMode.ts";

type ToastsModule = typeof import("../../src/components/shell/AgentRemovalToasts.tsx");

let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let toasts: ToastsModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  toasts = await import("../../src/components/shell/AgentRemovalToasts.tsx");
});

afterEach(async () => {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[aria-label^="Dismiss"]')) {
    await act(async () => button.click());
  }
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Harness() {
  return (
    <>
      <output>{[...useGoneAgentIds()].join()}</output>
      <toasts.AgentRemovalToasts />
    </>
  );
}

const render = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
};

const gone = () => (document.querySelector("output")?.textContent ?? "").split(",");
const text = () => document.body.textContent ?? "";

describe("removing an agent in the background", () => {
  test("the agent is gone at once while the toast says it is being removed", async () => {
    await render();
    const server = Promise.withResolvers<void>();
    await act(async () => {
      void startAgentRemoval({ id: "slow", name: "Ada", run: () => server.promise });
    });
    expect(gone()).toContain("slow");
    expect(text()).toContain("Removing Ada");

    await act(async () => server.resolve());
    expect(text()).toContain("Removed Ada");
    expect(gone()).toContain("slow");
  });

  test("a failure brings the agent back, says why, and can be tried again", async () => {
    await render();
    let attempts = 0;
    const run = async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("The machine is offline.");
    };
    await act(async () => startAgentRemoval({ id: "flaky", name: "Bea", run }));
    expect(gone()).not.toContain("flaky");
    expect(text()).toContain("Couldn’t remove Bea");
    expect(text()).toContain("The machine is offline.");

    const retry = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Try again",
    );
    await act(async () => retry?.click());
    expect(attempts).toBe(2);
    expect(gone()).toContain("flaky");
    expect(text()).toContain("Removed Bea");
  });

  test("confirming twice removes once", async () => {
    await render();
    let attempts = 0;
    const run = async () => {
      attempts += 1;
    };
    await act(async () => {
      await Promise.all([
        startAgentRemoval({ id: "twice", name: "Cy", run }),
        startAgentRemoval({ id: "twice", name: "Cy", run }),
      ]);
    });
    expect(attempts).toBe(1);
  });
});
