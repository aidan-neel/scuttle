import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ScuttleDevServerApi } from "@scuttle/client-runtime";
import type {
  DevServerLogs,
  DevServerSnapshot,
  StartDevServerRequest,
  TunnelSnapshot,
} from "@scuttle/contracts";
import { DevServerId, ProjectId, ThreadId, TunnelId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type PopoverModule = typeof import("../../../src/components/devServers/DevServersPopover.tsx");
type EventsModule = typeof import("../../../src/lib/platformEvents.ts");

const CLIENT = Bun.resolveSync(
  "../../../src/components/devServers/devServerClient.ts",
  import.meta.dir,
);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);

const PROJECT = ProjectId.make("project-1");
const THREAD = ThreadId.make("thread-1");
const CWD = "/repo/worktrees/feature";
const AT = "2026-12-08T10:00:00.000Z";

const base = (id: string, name: string) => ({
  id: DevServerId.make(id),
  origin: "managed" as const,
  projectId: PROJECT,
  threadId: null,
  name,
  command: "bun run dev",
  cwd: CWD,
  startedAt: AT,
  lastOutputAt: AT,
});

const WEB: DevServerSnapshot = {
  ...base("ds-web", "web"),
  status: "running",
  pid: 41,
  port: 5173,
  url: "http://localhost:5173",
};
const API: DevServerSnapshot = {
  ...base("ds-api", "api"),
  status: "crashed",
  exitCode: 1,
  stoppedAt: AT,
  error: "EADDRINUSE: port 4000 is already in use",
};
const STORYBOOK: DevServerSnapshot = {
  ...base("ds-sb", "storybook"),
  origin: "external",
  projectId: null,
  status: "running",
  pid: null,
  port: 6006,
  url: "http://localhost:6006",
};
const OTHER_PROJECT: DevServerSnapshot = {
  ...WEB,
  id: DevServerId.make("ds-other"),
  name: "elsewhere",
  projectId: ProjectId.make("project-2"),
};
const TUNNEL: TunnelSnapshot = {
  id: TunnelId.make("tn-1"),
  label: "devbox web",
  transport: "ssh",
  environmentId: null,
  environmentName: "devbox",
  devServerId: null,
  remoteHost: "127.0.0.1",
  remotePort: 3000,
  localPort: 41000,
  localUrl: "http://localhost:41000",
  proxyPath: "/api/tunnels/tn-1/proxy/",
  openedAt: AT,
  status: "open",
};

let servers: ReadonlyArray<DevServerSnapshot> = [];
let tunnels: ReadonlyArray<TunnelSnapshot> = [];
let logReads = 0;
let listReads = 0;
const calls: string[] = [];
const started: StartDevServerRequest[] = [];

const LOGS: DevServerLogs = {
  id: WEB.id,
  truncated: false,
  lines: [
    { stream: "stdout", text: "VITE v7 ready in 312 ms", at: AT },
    { stream: "stderr", text: "warn: browserslist is old", at: AT },
  ],
};

const fakeApi: ScuttleDevServerApi = {
  listDevServers: async () => {
    listReads += 1;
    return servers;
  },
  listTunnels: async () => tunnels,
  startDevServer: async (input) => {
    started.push(input);
    return { server: { ...WEB, id: DevServerId.make("ds-new"), name: "docs" }, reused: false };
  },
  stopDevServer: async (id) => {
    calls.push(`stop ${id}`);
    return { ...base(id, "web"), status: "stopped", exitCode: 0, stoppedAt: AT };
  },
  restartDevServer: async (id) => {
    calls.push(`restart ${id}`);
    return WEB;
  },
  getDevServerLogs: async (id, options) => {
    logReads += 1;
    calls.push(`logs ${id} ${options?.tail}`);
    return LOGS;
  },
  openTunnel: async (input) => {
    calls.push(`tunnel ${input.devServerId}`);
    return { tunnel: TUNNEL, reused: true };
  },
  closeTunnel: async (id) => {
    calls.push(`close ${id}`);
  },
};

let isoLayoutEffect: Record<string, unknown> = {};
let clientModule: Record<string, unknown> = {};
let reactDom: typeof import("react-dom/client");
let popover: PopoverModule;
let events: EventsModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  clientModule = { ...(await import(CLIENT)) };
  await mock.module(CLIENT, () => ({ getDevServerApi: async () => fakeApi }));
  GlobalRegistrator.register({ url: "http://localhost:5173/" });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  reactDom = await import("react-dom/client");
  events = await import("../../../src/lib/platformEvents.ts");
  popover = await import("../../../src/components/devServers/DevServersPopover.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  calls.length = 0;
  started.length = 0;
  logReads = 0;
  listReads = 0;
});

afterAll(async () => {
  await mock.module(CLIENT, () => clientModule);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = (ms = 30) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

const mount = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = reactDom.createRoot(container);
  await act(async () =>
    root?.render(<popover.DevServersPopover projectId={PROJECT} threadId={THREAD} cwd={CWD} />),
  );
  await settle();
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label^='Dev servers']");
  if (trigger === null) throw new Error("The dev servers trigger did not render.");
  return trigger;
};

const open = async () => {
  const trigger = await mount();
  await act(async () => trigger.click());
  await settle();
  return trigger;
};

const popup = () => {
  const found = document.querySelector<HTMLElement>("[role='dialog'][aria-label='Dev servers']");
  if (found === null) throw new Error("The dev servers popover is not open.");
  return found;
};

const action = (label: string) =>
  popup().querySelector<HTMLButtonElement>(`button[aria-label='${label}']`) ??
  [...popup().querySelectorAll("button")].find((button) => button.textContent === label) ??
  null;

const click = async (label: string) => {
  const button = action(label);
  if (button === null) throw new Error(`No "${label}" action in the popover.`);
  await act(async () => button.click());
  await settle();
};

const typeInto = async (label: string, text: string) => {
  const input = popup().querySelector<HTMLInputElement>(`input[aria-label='${label}']`);
  if (input === null) throw new Error(`No "${label}" field in the popover.`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("Dev servers popover", () => {
  test("badges the trigger with running servers and open tunnels for this project", async () => {
    servers = [WEB, API, STORYBOOK, OTHER_PROJECT];
    tunnels = [TUNNEL];
    const trigger = await mount();

    expect(trigger.getAttribute("aria-label")).toBe("Dev servers, 3 active");
    expect(trigger.textContent).toBe("3");
  });

  test("shows no badge when nothing is running", async () => {
    servers = [API];
    tunnels = [];
    const trigger = await mount();

    expect(trigger.getAttribute("aria-label")).toBe("Dev servers");
    expect(trigger.textContent).toBe("");
  });

  test("lists this project's servers and tunnels with their actions", async () => {
    servers = [API, WEB, STORYBOOK, OTHER_PROJECT];
    tunnels = [TUNNEL];
    await open();
    const text = popup().textContent ?? "";

    expect(text).toContain("web:5173");
    expect(text).toContain("EADDRINUSE: port 4000 is already in use");
    expect(text).toContain("storybook:6006external");
    expect(text).not.toContain("elsewhere");
    expect(text).toContain("devbox web");
    expect(text).toContain("devbox :3000");
    expect(text).toContain("localhost:41000");

    for (const label of ["Open web", "Copy web URL", "Tunnel web", "Show web logs"]) {
      expect(action(label)).not.toBeNull();
    }
    expect(action("Restart web")).not.toBeNull();
    expect(action("Stop web")).not.toBeNull();
    expect(action("Restart api")).not.toBeNull();
    expect(action("Stop api")).toBeNull();
    expect(action("Open storybook")).not.toBeNull();
    expect(action("Stop storybook")).toBeNull();
    expect(action("Restart storybook")).toBeNull();
    expect(action("Copy devbox web tunnel URL")).not.toBeNull();
    expect(action("Close devbox web tunnel")).not.toBeNull();

    const rows = [...popup().querySelectorAll("li")].map((row) => row.textContent ?? "");
    expect(rows[0]).toStartWith("web");
    expect(rows.at(-1)).toContain("devbox web");
  });

  test("expands logs inline and keeps polling while the server runs", async () => {
    servers = [WEB];
    tunnels = [];
    await open();
    await click("Show web logs");

    const logs = popup().querySelector("pre[aria-label='web logs']");
    expect(logs?.textContent).toBe("VITE v7 ready in 312 mswarn: browserslist is old");
    expect(action("Hide web logs")?.getAttribute("aria-pressed")).toBe("true");
    expect(calls).toContain("logs ds-web 200");

    await settle(1_600);
    expect(logReads).toBe(2);

    await click("Hide web logs");
    expect(popup().querySelector("pre")).toBeNull();
  });

  test("stops a server, opens a tunnel to it, and closes a tunnel", async () => {
    servers = [WEB];
    tunnels = [];
    await open();
    await click("Tunnel web");
    expect(popup().textContent).toContain("localhost:41000");

    await click("Close devbox web tunnel");
    expect(popup().textContent).toContain("No tunnels open");

    await click("Stop web");
    expect(calls).toEqual(["tunnel ds-web", "close tn-1", "stop ds-web"]);
    expect(popup().textContent).toContain("exited 0");
    expect(action("Stop web")).toBeNull();
  });

  test("applies pushed updates while open", async () => {
    servers = [WEB];
    tunnels = [TUNNEL];
    await open();

    await act(async () =>
      events.emitPlatformEvents([
        { kind: "devServer.removed", serverId: WEB.id },
        { kind: "tunnel.closed", tunnelId: TUNNEL.id },
        { kind: "devServer.updated", server: { ...API, name: "worker" } },
      ]),
    );

    const text = popup().textContent ?? "";
    expect(text).not.toContain("web:5173");
    expect(text).toContain("No tunnels open");
    expect(text).toContain("worker");
  });

  test("starts a dev server from the empty state in the thread's folder", async () => {
    servers = [];
    tunnels = [];
    await open();
    expect(popup().textContent).toContain("No dev servers running");

    await click("Start dev server");
    expect(action("Start dev server")?.getAttribute("aria-expanded")).toBe("true");
    const cwd = popup().querySelector<HTMLInputElement>("input[aria-label='Working directory']");
    expect(cwd?.value).toBe(CWD);

    await typeInto("Command", "bun run docs");
    const form = popup().querySelector("form[aria-label='Start dev server']");
    await act(async () => form?.dispatchEvent(new Event("submit", { bubbles: true })));
    await settle();

    expect(started).toEqual([
      { command: "bun run docs", cwd: CWD, projectId: PROJECT, threadId: THREAD },
    ]);
    expect(popup().querySelector("form")).toBeNull();
    expect(popup().textContent).toContain("docs:5173");
  });

  test("opens on the list it just loaded instead of fetching it again", async () => {
    servers = [WEB];
    await open();

    expect(listReads).toBe(1);
    expect(popup().textContent).toContain("web");
  });

  test("fetches again on open once the last load is more than a few seconds old", async () => {
    servers = [WEB];
    const realNow = Date.now;
    const trigger = await mount();
    expect(listReads).toBe(1);

    Date.now = () => realNow() + 4_000;
    try {
      await act(async () => trigger.click());
      await settle();
    } finally {
      Date.now = realNow;
    }

    expect(listReads).toBe(2);
  });
});
