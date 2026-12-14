import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { PromoteThreadToAgentInput, PromoteThreadToAgentResult } from "@scuttle/contracts";
import { act, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

type DialogModule = typeof import("../../../src/components/agents/PromoteThreadDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const THREAD = makeThread("thread-1", { title: "Fix the parser" });
const PROMOTED = makeAgent("agent-new", "thread-1", { name: "Fix the parser" });

const promote =
  mock<
    (threadId: string, input: PromoteThreadToAgentInput) => Promise<PromoteThreadToAgentResult>
  >();
const navigate = mock<(options: { to: string; params: { agentId: string } }) => Promise<void>>();

let originals: { workspace: object; router: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let dialog: DialogModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    router: { ...(await import(ROUTER)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceActions: () => ({ promoteThreadToAgent: promote }),
  }));
  await mock.module(ROUTER, () => ({ ...originals.router, useNavigate: () => navigate }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  dialog = await import("../../../src/components/agents/PromoteThreadDialog.tsx");
});

beforeEach(() => {
  promote.mockReset();
  navigate.mockReset();
  promote.mockResolvedValue({ agent: PROMOTED, seededMemories: [], seedSource: "none" });
  navigate.mockResolvedValue(undefined);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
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

function Harness() {
  const [open, setOpen] = useState(true);

  return (
    <>
      <p>{open ? "open" : "closed"}</p>
      <dialog.PromoteThreadDialog thread={THREAD} open={open} onOpenChange={setOpen} />
    </>
  );
}

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const render = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));
  await wait(30);
};

const field = (label: string) => {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (input === null) throw new Error(`No input labelled ${label}.`);

  return input;
};

const type = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const seedSwitch = () =>
  document.querySelector<HTMLElement>(`[role="switch"][aria-label="${dialog.SEED_LABEL}"]`);

const submitButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]');

const submit = async () => {
  const form = document.querySelector<HTMLFormElement>('[role="dialog"] form');
  await act(async () => form?.requestSubmit());
  await wait(30);
};

describe("PromoteThreadDialog", () => {
  test("prefills the name from the thread title and turns history seeding on", async () => {
    await render();

    expect(document.body.textContent).toContain("Promote to Scuttlehead");
    expect(field("Scuttlehead name").value).toBe("Fix the parser");
    expect(field("Purpose (optional)").value).toBe("");
    expect(seedSwitch()?.getAttribute("aria-checked")).toBe("true");
    expect(submitButton()?.disabled).toBe(false);
  });

  test("promotes with the shown name, seeds from history, and opens the new Bot", async () => {
    await render();
    await submit();

    expect(promote).toHaveBeenCalledWith("thread-1", {
      name: "Fix the parser",
      seedFromHistory: true,
    });
    expect(navigate).toHaveBeenCalledWith({
      to: "/bots/$agentId",
      params: { agentId: "agent-new" },
    });
    expect(document.body.textContent).toContain("closed");
  });

  test("sends the edited name and purpose and skips seeding when the switch is off", async () => {
    await render();
    await type(field("Scuttlehead name"), "  Parser Lead ");
    await type(field("Purpose (optional)"), " Owns the parser ");
    await act(async () => seedSwitch()?.click());
    expect(seedSwitch()?.getAttribute("aria-checked")).toBe("false");
    await submit();

    expect(promote).toHaveBeenCalledWith("thread-1", {
      name: "Parser Lead",
      purpose: "Owns the parser",
      seedFromHistory: false,
    });
  });

  test("blocks an empty name", async () => {
    await render();
    await type(field("Scuttlehead name"), "   ");

    expect(submitButton()?.disabled).toBe(true);
  });

  test("shows the server's reason, stays open, and lets the user retry", async () => {
    promote.mockRejectedValueOnce(new Error("Stop the running turn before promoting this thread."));
    await render();
    await submit();

    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Stop the running turn",
    );
    expect(document.body.textContent).toContain("open");
    expect(navigate).not.toHaveBeenCalled();
    expect(submitButton()?.disabled).toBe(false);

    await submit();

    expect(promote).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  test("disables the form while promoting and ignores a second submit", async () => {
    const pending = Promise.withResolvers<PromoteThreadToAgentResult>();
    promote.mockReturnValueOnce(pending.promise);
    await render();
    await submit();
    await submit();

    expect(promote).toHaveBeenCalledTimes(1);
    expect(submitButton()?.disabled).toBe(true);
    expect(field("Scuttlehead name").disabled).toBe(true);
    expect(document.body.textContent).toContain("Promoting…");

    pending.resolve({ agent: PROMOTED, seededMemories: [], seedSource: "none" });
    await wait(30);

    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
