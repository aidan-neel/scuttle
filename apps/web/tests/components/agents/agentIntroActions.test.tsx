import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ComponentProps } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type IntroActionsModule = typeof import("../../../src/components/agents/AgentIntroActions.tsx");

let client: ClientModule;
let introActions: IntroActionsModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  introActions = await import("../../../src/components/agents/AgentIntroActions.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

async function render(props: ComponentProps<IntroActionsModule["AgentIntroActions"]>) {
  const host = document.createElement("div");
  document.body.append(host);
  const nextRoot = client.createRoot(host);
  root = nextRoot;
  await act(async () => nextRoot.render(<introActions.AgentIntroActions {...props} />));
}

function buttonNamed(name: string): HTMLButtonElement {
  const match = [...document.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === name,
  );
  if (match === undefined) throw new Error(`No button named "${name}" rendered.`);

  return match;
}

const noop = () => undefined;

describe("AgentIntroActions keyboard reach", () => {
  test("View Scuttlehead and Introduce stay in the Tab order with a rounded focus ring", async () => {
    await render({
      onViewAgent: noop,
      introduce: { kind: "ready", busy: false, onIntroduce: noop },
    });

    for (const name of ["View Scuttlehead", "Introduce"]) {
      const button = buttonNamed(name);
      expect(button.getAttribute("tabindex")).toBe("0");
      expect(button.className).toContain("rounded-sm");
      expect(button.className).toContain("focus-visible:shadow-focus");
    }
  });

  test("View Scuttlehead hands its own element to onViewAgent so focus can return to it", async () => {
    const openers: Array<HTMLElement> = [];
    await render({ onViewAgent: (opener) => openers.push(opener), introduce: { kind: "hidden" } });

    const viewBot = buttonNamed("View Scuttlehead");
    await act(async () => viewBot.click());

    expect(openers).toEqual([viewBot]);
  });

  test("Introduce is not rendered when the intro is hidden", async () => {
    await render({ onViewAgent: noop, introduce: { kind: "hidden" } });

    expect(document.querySelectorAll("button")).toHaveLength(1);
  });
});
