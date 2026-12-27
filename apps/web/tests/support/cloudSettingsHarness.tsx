import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, mock } from "bun:test";
import type { CloudStatus } from "@scuttle/contracts";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetLinkedEnvironmentsCache } from "../../src/components/environment/linkedEnvironments.ts";
import { resetSignedOutFleet } from "../../src/lib/fleet.tsx";
import { resetHatchCache } from "../../src/lib/hatch.ts";
import { resetRenderModeCache } from "../../src/lib/renderMode.ts";
import { resetSshEnvironmentsCache } from "../../src/lib/sshEnvironments.ts";
import "./happyDomAnimationCancel.ts";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type MotionModule = typeof import("motion/react");
export type Reply = { readonly status: number; readonly body?: unknown };

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);

export const SIGNED_OUT: CloudStatus = {
  cloudUrl: "https://api.usescuttle.com",
  account: { kind: "signed-out" },
  sync: { enabled: true, version: null, lastSyncedAt: null },
  telemetry: { enabled: true, blockedBy: null },
};

export const SIGNED_IN = {
  ...SIGNED_OUT,
  account: {
    kind: "signed-in",
    signedInAt: "2026-12-06T10:00:00Z",
    user: {
      id: "u_1",
      login: "octocat",
      name: "Mona",
      avatarUrl: null,
      createdAt: "2026-12-01T00:00:00Z",
    },
  },
  sync: { enabled: true, version: 3, lastSyncedAt: null },
};

export const EMAIL_USER = {
  ...SIGNED_IN,
  account: {
    ...SIGNED_IN.account,
    user: {
      ...SIGNED_IN.account.user,
      login: "mona",
      provider: "email",
      email: "mona@example.com",
    },
  },
};

export const BUILD_BOX = {
  id: "env_1",
  name: "build-box",
  hostname: "build-box.local",
  os: "darwin",
  arch: "arm64",
  scuttleVersion: "0.2.0",
  status: "online",
  localServer: "up",
  lastSeenAt: null,
  createdAt: "2026-12-01T00:00:00Z",
};

export const SSH_HOST = {
  environment: {
    ...BUILD_BOX,
    id: "ssh_1",
    name: "devbox",
    hostname: "devbox.lan",
    os: "linux",
    arch: "x64",
  },
  ssh: { label: "devbox", target: "dev@devbox", port: 2222 },
  state: { kind: "connected", rttMs: 4 },
};

let isoLayoutEffect: Record<string, unknown>;
let client: ClientModule;
let routerModule: RouterModule;
let motion: MotionModule;
let root: Root | null = null;
let routes: Record<string, Reply> = {};

/** Replies by URL, or by method and URL ("POST /api/x") when one address answers both. */
export const setRoutes = (next: Record<string, Reply>) => {
  routes = next;
};

export let requests: Array<{
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}> = [];
const realFetch = globalThis.fetch;

/** Each test file calls this once, so every file gets its own DOM, fetch stub, and cleanup. */
export const useCloudSettingsHarness = () => {
  beforeAll(async () => {
    isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
    await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const sent: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        const url = String(input);
        const method = init?.method ?? "GET";
        requests.push({ url, method, body: sent });
        const reply = routes[`${method} ${url}`] ?? routes[url] ?? { status: 404 };
        const body = reply.body === undefined ? "" : JSON.stringify(reply.body);
        return new Response(body, { status: reply.status });
      },
      { preconnect: realFetch.preconnect },
    );
    client = await import("react-dom/client");
    routerModule = await import("@tanstack/react-router");
    motion = await import("motion/react");
    motion.MotionGlobalConfig.skipAnimations = true;
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    requests = [];
    resetLinkedEnvironmentsCache();
    resetSshEnvironmentsCache();
    resetHatchCache();
    resetSignedOutFleet();
    document.body.innerHTML = "";
  });

  afterAll(async () => {
    globalThis.fetch = realFetch;
    await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
    motion.MotionGlobalConfig.skipAnimations = false;
    resetRenderModeCache();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });
};

export const nextTask = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

export const renderComponent = async (component: () => ReactNode, settledText: string) => {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const router = createRouter({
    routeTree: createRootRoute({ component }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const host = document.createElement("div");
  document.body.append(host);
  await router.load();
  await act(async () => {
    root = client.createRoot(host);
    root.render(<RouterProvider router={router} />);
  });
  for (let task = 0; task < 50 && !host.textContent?.includes(settledText); task++) {
    await nextTask();
  }
  expect(host.textContent).toContain(settledText);

  return host;
};

export const buttonByText = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(text));

export const buttonNamed = (host: HTMLElement, name: string) =>
  host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

export const radioByText = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (radio) => radio.textContent === text,
  );

export const switchNamed = (host: HTMLElement, name: string) =>
  host.querySelector(`[role="switch"][aria-label="${name}"]`);

export const inputLabelled = (host: HTMLElement, label: string) => {
  const id = [...host.querySelectorAll("label")].find((el) => el.textContent === label)?.htmlFor;
  const input = id === undefined ? null : host.ownerDocument.getElementById(id);
  if (!(input instanceof HTMLInputElement)) throw new Error(`No input labelled ${label}.`);

  return input;
};

export const typeInto = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

export const waitForText = async (host: HTMLElement, text: string) => {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline && !host.textContent?.includes(text)) await nextTask();
  expect(host.textContent).toContain(text);
};

export const waitForGone = async (selector: string) => {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline && document.querySelector(selector) !== null) await nextTask();
  expect(document.querySelector(selector)).toBeNull();
};
