import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Agent } from "@scuttle/contracts";
import { act, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeAgent } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type ConfirmModule = typeof import("../../../src/components/agents/AgentPageRemoveConfirm.tsx");
type DialogModule = typeof import("../../../src/components/ui/ConfirmDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const HOME_COMPOSER = "composer-prompt";
let ADA = makeAgent("ada", "t-ada", { name: "Ada" });
let run = 0;

interface Page {
  readonly agent: Agent | undefined;
  readonly at: "bot" | "home";
}

const listeners = new Set<() => void>();
let page: Page = { agent: ADA, at: "bot" };
let failDelete = false;
let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: ClientModule;
let confirmModule: ConfirmModule;
let dialogModule: DialogModule;
let motion: typeof import("motion/react");
let root: Root | null = null;

const publish = (next: Page) => {
  page = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const deleteAgent = async () => {
  if (failDelete) throw new Error("The server refused the removal");
  publish({ ...page, agent: undefined });
};

const navigate = async () => {
  flushSync(() => publish({ ...page, at: "home" }));
};

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceActions: () => ({ deleteAgent }),
  }));
  await mock.module(ROUTER, () => ({ ...originals.router, useNavigate: () => navigate }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  confirmModule = await import("../../../src/components/agents/AgentPageRemoveConfirm.tsx");
  dialogModule = await import("../../../src/components/ui/ConfirmDialog.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  listeners.clear();
  failDelete = false;
  run += 1;
  ADA = makeAgent(`ada-${run}`, "t-ada", { name: "Ada" });
  page = { agent: ADA, at: "bot" };
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(ROUTER, () => originals.router);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

// The sidebar's New agent survives the removal, and an earlier dialog it opened puts it in Base UI's
// return-focus history. The bot page, its tab menu and its confirm dialog all unmount.
function App() {
  const { AgentPageRemoveConfirm } = confirmModule;
  const { ConfirmDialog } = dialogModule;
  const current = useSyncExternalStore(subscribe, () => page);
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState(false);

  return (
    <>
      <button type="button" aria-label="New agent" onClick={() => setCreating(true)} />
      <ConfirmDialog
        open={creating}
        onOpenChange={setCreating}
        title="Create an agent?"
        description="Stands in for the New agent dialog."
        confirmLabel="Create"
        tone="primary"
        onConfirm={() => undefined}
      />
      {current.at === "bot" && current.agent !== undefined && (
        <>
          <button type="button" aria-label="Ada options" onClick={() => setRemoving(true)} />
          <AgentPageRemoveConfirm
            agent={current.agent}
            open={removing}
            onOpenChange={setRemoving}
          />
        </>
      )}
      {current.at === "home" && <div id={HOME_COMPOSER} tabIndex={-1} />}
    </>
  );
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const byLabel = (label: string) => {
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (button === null) throw new Error(`No ${label} button`);

  return button;
};

const dialogButton = (text: string) => {
  const button = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
  ].find((candidate) => candidate.textContent === text);
  if (button === undefined) throw new Error(`The open dialog has no ${text} button`);

  return button;
};

const press = async (button: HTMLButtonElement) => {
  button.focus();
  await act(async () => button.click());
  await settle();
};

const renderBotPage = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<App />));
  await press(byLabel("New agent"));
  await press(dialogButton("Cancel"));
  expect(document.activeElement).toBe(byLabel("New agent"));
  await press(byLabel("Ada options"));
};

describe("Remove agent from the bot's own page", () => {
  test("focus lands on the Home composer, not a control an earlier dialog returned to", async () => {
    await renderBotPage();
    await press(dialogButton("Remove agent"));

    expect(page.at).toBe("home");
    expect(document.activeElement?.id || document.activeElement?.getAttribute("aria-label")).toBe(
      HOME_COMPOSER,
    );
  });

  test("Cancel returns focus to the control that opened the confirm", async () => {
    await renderBotPage();
    await press(dialogButton("Cancel"));

    expect(document.activeElement).toBe(byLabel("Ada options"));
  });

  test("the page is left at once and a failure is reported in the background", async () => {
    failDelete = true;
    await renderBotPage();
    await press(dialogButton("Remove agent"));

    expect(page.at).toBe("home");
    expect(page.agent).toBe(ADA);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement?.id).toBe(HOME_COMPOSER);
  });
});
