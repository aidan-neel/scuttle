import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type RunButtonModule = typeof import("../../../src/components/issues/IssueRunButton.tsx");

const LONG_NAME = "Scuttle L15 Sandbox With A Very Long Name For Truncation Checks";

let client: ClientModule;
let runButton: RunButtonModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  runButton = await import("../../../src/components/issues/IssueRunButton.tsx");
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

async function renderRunButton(running: boolean): Promise<HTMLButtonElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const nextRoot = client.createRoot(host);
  root = nextRoot;
  await act(async () =>
    nextRoot.render(
      <runButton.IssueRunButton botName={LONG_NAME} running={running} onRun={() => undefined} />,
    ),
  );
  const button = host.querySelector("button");
  if (button === null) throw new Error("IssueRunButton rendered no button.");

  return button;
}

function labelOf(button: HTMLButtonElement): HTMLElement {
  const label = [...button.children].find((child) => child.tagName === "SPAN");
  if (!(label instanceof HTMLElement)) throw new Error("The run button has no direct label span.");

  return label;
}

describe("IssueRunButton with a long bot name", () => {
  test("stays within its container and truncates the label with an ellipsis", async () => {
    const button = await renderRunButton(false);
    const label = labelOf(button);

    expect(button.classList.contains("max-w-full")).toBe(true);
    expect(label.classList.contains("min-w-0")).toBe(true);
    expect(label.classList.contains("truncate")).toBe(true);
    expect(button.querySelector("svg")?.parentElement).toBe(button);
  });

  test("keeps the full bot name as the button's text while starting and idle", async () => {
    expect((await renderRunButton(false)).textContent).toBe(`Run with ${LONG_NAME}`);
    await act(async () => root?.unmount());
    expect((await renderRunButton(true)).textContent).toBe("Starting…");
  });
});
