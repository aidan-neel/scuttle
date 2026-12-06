import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { CloudStatus } from "@scuttle/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type RouterModule = typeof import("@tanstack/react-router");
type SectionModule = typeof import("../../../src/components/settings/CloudSection.tsx");
type Reply = { readonly status: number; readonly body?: unknown };

const SIGNED_OUT: CloudStatus = {
  cloudUrl: "https://api.usescuttle.com",
  account: { kind: "signed-out" },
  sync: { version: null, lastSyncedAt: null },
  telemetry: { enabled: true, blockedBy: null },
};

const SIGNED_IN = {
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
  sync: { version: 3, lastSyncedAt: null },
};

const BUILD_BOX = {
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

let client: ClientModule;
let routerModule: RouterModule;
let section: SectionModule;
let root: Root | null = null;
let routes: Record<string, Reply> = {};
const realFetch = globalThis.fetch;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL) => {
      const reply = routes[String(input)] ?? { status: 404 };
      const body = reply.body === undefined ? "" : JSON.stringify(reply.body);
      return new Response(body, { status: reply.status });
    },
    { preconnect: realFetch.preconnect },
  );
  client = await import("react-dom/client");
  routerModule = await import("@tanstack/react-router");
  section = await import("../../../src/components/settings/CloudSection.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const nextTask = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

const renderSection = async (settledText: string) => {
  const { createMemoryHistory, createRootRoute, createRouter, RouterProvider } = routerModule;
  const router = createRouter({
    routeTree: createRootRoute({ component: section.CloudSection }),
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

const buttonByText = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent?.includes(text));

describe("CloudSection", () => {
  test.each([
    { status: 503, body: { error: "Scuttle Cloud is unreachable." }, shown: "unreachable" },
    { status: 404, body: undefined, shown: "HTTP 404" },
  ])("shows the error inline when status returns $status", async ({ status, body, shown }) => {
    routes = { "/api/cloud/status": { status, body } };
    const errors = spyOn(console, "error");

    const host = await renderSection("Scuttle Cloud is unavailable");

    expect(host.textContent).toContain(shown);
    expect(buttonByText(host, "Retry")).toBeDefined();
    expect(buttonByText(host, "Privacy policy")).toBeDefined();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test("offers GitHub sign-in and disables account features when signed out", async () => {
    routes = { "/api/cloud/status": { status: 200, body: SIGNED_OUT } };

    const host = await renderSection("Sign in with GitHub");

    expect(buttonByText(host, "Sign in with GitHub")).toBeDefined();
    expect(buttonByText(host, "Sync now")?.disabled).toBe(true);
    expect(buttonByText(host, "Link machine")?.disabled).toBe(true);
    expect(host.textContent).toContain("curl -fsSL https://api.usescuttle.com/install.sh");
    expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
  });

  test("turns the metrics switch off and disables it when DO_NOT_TRACK blocks it", async () => {
    const blocked = { ...SIGNED_OUT, telemetry: { enabled: true, blockedBy: "DO_NOT_TRACK" } };
    routes = { "/api/cloud/status": { status: 200, body: blocked } };

    const host = await renderSection("Turned off by DO_NOT_TRACK=1");
    const metricsSwitch = host.querySelector('[role="switch"]');

    expect(metricsSwitch?.getAttribute("aria-checked")).toBe("false");
    expect(metricsSwitch?.hasAttribute("data-disabled")).toBe(true);
  });

  test("lists linked environments for a signed-in account", async () => {
    routes = {
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
    };

    const host = await renderSection("macOS · arm64");

    expect(host.textContent).toContain("@octocat on GitHub");
    expect(host.textContent).toContain("Synced · v3");
    expect(host.textContent).toContain("build-box");
    expect(host.textContent).toContain("macOS · arm64 · Not seen yet");
    expect(host.textContent).toContain("Online");
  });

  test("shows the environments error without sample rows when the list fails to load", async () => {
    routes = {
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 503, body: { error: "Scuttle Cloud is unreachable." } },
    };

    const host = await renderSection("Scuttle Cloud is unreachable.");

    expect(host.textContent).toContain("@octocat on GitHub");
    expect(host.textContent).not.toContain("workstation");
    expect(host.textContent).not.toContain("Last seen");
  });
});
