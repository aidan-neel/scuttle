import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CreateExternalMcpServerInput, ExternalMcpServer } from "@scuttle/contracts";
import { McpServerId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

type DialogModule = typeof import("../../../src/components/settings/EditMcpServerDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

const LINEAR: ExternalMcpServer = {
  id: McpServerId.make("mcp-linear"),
  name: "linear",
  transport: "http",
  url: "https://mcp.linear.app/mcp",
  args: [],
  env: {},
  headers: {},
  enabled: true,
  scope: "global",
  createdAt: "2026-12-05T00:00:00.000Z",
  updatedAt: "2026-12-05T00:00:00.000Z",
};

const state: WorkspaceState = { ...createInitialWorkspaceState(), loading: false };
const createMcpServer = mock(async (_input: CreateExternalMcpServerInput) => undefined);
const updateMcpServer = mock(async () => undefined);
const api = { createMcpServer, updateMcpServer };

let originals: { workspace: object; platform: object; isoLayoutEffect: object };
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let dialog: DialogModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = {
    workspace: { ...(await import(WORKSPACE)) },
    platform: { ...(await import(PLATFORM)) },
    isoLayoutEffect: { ...(await import(ISO_LAYOUT_EFFECT)) },
  };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  await mock.module(PLATFORM, () => ({
    ...originals.platform,
    getPlatformApi: async () => api,
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  dialog = await import("../../../src/components/settings/EditMcpServerDialog.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  createMcpServer.mockClear();
  updateMcpServer.mockClear();
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  await mock.module(PLATFORM, () => originals.platform);
  await mock.module(ISO_LAYOUT_EFFECT, () => originals.isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderDialog = async (server: ExternalMcpServer | null = null) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(
      <dialog.EditMcpServerDialog
        open
        server={server}
        onOpenChange={() => undefined}
        onSaved={() => undefined}
      />,
    ),
  );
  await settle();
};

const field = (label: string) => {
  const element = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (element === null) throw new Error(`The ${label} field is not on screen.`);
  return element;
};

const radios = (group: string) => {
  const radiogroup = document.querySelector(`[role="radiogroup"][aria-label="${group}"]`);
  if (radiogroup === null) throw new Error(`The ${group} switch is not on screen.`);
  return [...radiogroup.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
};

const radioNamed = (group: string, name: string) => {
  const radio = radios(group).find((candidate) => candidate.textContent?.trim() === name);
  if (radio === undefined) throw new Error(`No ${name} option is in the ${group} switch.`);
  return radio;
};

const typeInto = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const pressButton = async (name: string) => {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === name,
  );
  if (button === undefined) throw new Error(`The ${name} button is not on screen.`);
  await act(async () => button.focus());
  await act(async () => button.click());
  await settle();
};

const pressKey = (target: Element, key: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

describe("Add MCP server dialog keyboard access", () => {
  test("puts focus on the Name field when it opens", async () => {
    await renderDialog();

    expect(document.activeElement === field("Name")).toBe(true);
  });

  test.each(["Input mode", "Transport"])(
    "gives the selected %s option an explicit tab stop and the rest a roving one",
    async (group) => {
      await renderDialog();

      expect(radios(group).map((radio) => radio.getAttribute("tabindex"))).toEqual(["0", "-1"]);
    },
  );

  test("Arrow Right on Stdio command selects and focuses HTTP / SSE", async () => {
    await renderDialog();
    const stdio = radioNamed("Transport", "Stdio command");
    await act(async () => stdio.focus());

    await pressKey(stdio, "ArrowRight");

    const http = radioNamed("Transport", "HTTP / SSE");
    expect(http.getAttribute("aria-checked")).toBe("true");
    expect(http.getAttribute("tabindex")).toBe("0");
    expect(document.activeElement === http).toBe(true);
    expect(field("URL")).not.toBeNull();
  });

  test("Arrow Left on Form wraps to Paste JSON and shows the JSON field", async () => {
    await renderDialog();
    const form = radioNamed("Input mode", "Form");
    await act(async () => form.focus());

    await pressKey(form, "ArrowLeft");

    const json = radioNamed("Input mode", "Paste JSON");
    expect(json.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement === json).toBe(true);
    expect(document.querySelector('textarea[aria-label="MCP servers JSON"]')).not.toBeNull();
  });

  test("moves focus to Name when Add server is pressed with no name", async () => {
    await renderDialog();

    await pressButton("Add server");

    expect(document.body.textContent).toContain("Enter a server name.");
    expect(createMcpServer).not.toHaveBeenCalled();
    expect(document.activeElement === field("Name")).toBe(true);
  });

  test("moves focus to Name when Save changes is pressed after clearing an existing name", async () => {
    await renderDialog(LINEAR);
    await typeInto(field("Name"), "  ");
    await act(async () => field("URL").focus());

    await pressButton("Save changes");

    expect(document.body.textContent).toContain("Enter a server name.");
    expect(updateMcpServer).not.toHaveBeenCalled();
    expect(document.activeElement === field("Name")).toBe(true);
  });
});
