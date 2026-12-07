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
  sync: { enabled: true, version: null, lastSyncedAt: null },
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
  sync: { enabled: true, version: 3, lastSyncedAt: null },
};

const EMAIL_USER = {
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
let requests: Array<{ readonly url: string; readonly body: unknown }> = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const sent: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      requests.push({ url: String(input), body: sent });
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
  requests = [];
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

const radioByText = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (radio) => radio.textContent === text,
  );

const switchNamed = (host: HTMLElement, name: string) =>
  host.querySelector(`[role="switch"][aria-label="${name}"]`);

const inputLabelled = (host: HTMLElement, label: string) => {
  const id = [...host.querySelectorAll("label")].find((el) => el.textContent === label)?.htmlFor;
  const input = id === undefined ? null : host.ownerDocument.getElementById(id);
  if (!(input instanceof HTMLInputElement)) throw new Error(`No input labelled ${label}.`);

  return input;
};

const typeInto = (input: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const waitForText = async (host: HTMLElement, text: string) => {
  for (let task = 0; task < 50 && !host.textContent?.includes(text); task++) await nextTask();
  expect(host.textContent).toContain(text);
};

describe("CloudSection", () => {
  test.each([
    { status: 503, body: { error: "Scuttle Connect is unreachable." }, shown: "unreachable" },
    { status: 404, body: undefined, shown: "HTTP 404" },
  ])("shows the error inline when status returns $status", async ({ status, body, shown }) => {
    routes = { "/api/cloud/status": { status, body } };
    const errors = spyOn(console, "error");

    const host = await renderSection("Scuttle Connect is unavailable");

    expect(host.textContent).toContain(shown);
    expect(buttonByText(host, "Retry")).toBeDefined();
    expect(buttonByText(host, "Privacy policy")).toBeDefined();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test("offers email and GitHub sign-in and disables account features when signed out", async () => {
    routes = { "/api/cloud/status": { status: 200, body: SIGNED_OUT } };

    const host = await renderSection("Continue with GitHub");

    expect(inputLabelled(host, "Email").autocomplete).toBe("email");
    expect(inputLabelled(host, "Password").autocomplete).toBe("current-password");
    expect(radioByText(host, "Create account")).toBeDefined();
    expect(buttonByText(host, "Sync now")).toBeUndefined();
    expect(host.textContent).not.toContain("Cloud server");
    expect(host.querySelector('input[aria-label="Cloud server URL"]')).toBeNull();
    expect(switchNamed(host, "Settings sync")?.hasAttribute("data-disabled")).toBe(true);
    expect(host.textContent).toContain("Sign in to sync");
    expect(buttonByText(host, "Link machine")?.disabled).toBe(true);
    expect(host.textContent).toContain("curl -fsSL https://api.usescuttle.com/install.sh");
    expect(switchNamed(host, "Send usage metrics")?.getAttribute("aria-checked")).toBe("true");
  });

  test("signs in with email and password and shows the account", async () => {
    routes = {
      "/api/cloud/status": { status: 200, body: SIGNED_OUT },
      "/api/cloud/signin/password": { status: 200, body: EMAIL_USER },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
    };
    const host = await renderSection("Continue with GitHub");

    await typeInto(inputLabelled(host, "Email"), " mona@example.com ");
    await typeInto(inputLabelled(host, "Password"), "hunter2-hunter2");
    await act(async () => host.querySelector("form")?.requestSubmit());
    await waitForText(host, "mona@example.com");

    expect(requests.find((request) => request.url === "/api/cloud/signin/password")?.body).toEqual({
      mode: "sign-in",
      email: "mona@example.com",
      password: "hunter2-hunter2",
    });
    expect(buttonByText(host, "Sign out")).toBeDefined();
  });

  test("shows the cloud's error inline when the password is wrong", async () => {
    routes = {
      "/api/cloud/status": { status: 200, body: SIGNED_OUT },
      "/api/cloud/signin/password": {
        status: 401,
        body: { error: "Email or password is incorrect." },
      },
    };
    const host = await renderSection("Continue with GitHub");

    await typeInto(inputLabelled(host, "Email"), "mona@example.com");
    await typeInto(inputLabelled(host, "Password"), "wrong");
    await act(async () => host.querySelector("form")?.requestSubmit());
    await waitForText(host, "Email or password is incorrect.");

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("incorrect");
  });

  test("asks for an 8-character password before creating an account", async () => {
    routes = { "/api/cloud/status": { status: 200, body: SIGNED_OUT } };
    const host = await renderSection("Continue with GitHub");

    await act(async () => radioByText(host, "Create account")?.click());
    await typeInto(inputLabelled(host, "Email"), "mona@example.com");
    await typeInto(inputLabelled(host, "Password"), "short");
    await act(async () => host.querySelector("form")?.requestSubmit());

    expect(inputLabelled(host, "Password").autocomplete).toBe("new-password");
    expect(host.textContent).toContain("Use at least 8 characters.");
    expect(requests.some((request) => request.url === "/api/cloud/signin/password")).toBe(false);
  });

  test("turns the metrics switch off and disables it when DO_NOT_TRACK blocks it", async () => {
    const blocked = { ...SIGNED_OUT, telemetry: { enabled: true, blockedBy: "DO_NOT_TRACK" } };
    routes = { "/api/cloud/status": { status: 200, body: blocked } };

    const host = await renderSection("Turned off by DO_NOT_TRACK=1");
    const metricsSwitch = switchNamed(host, "Send usage metrics");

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
    expect(switchNamed(host, "Settings sync")?.getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("Synced");
    expect(host.textContent).toContain("build-box");
    expect(host.textContent).toContain("macOS · arm64 · Not seen yet");
    expect(host.textContent).toContain("Online");
  });

  test("shows the email for an email account", async () => {
    routes = {
      "/api/cloud/status": { status: 200, body: EMAIL_USER },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
    };

    const host = await renderSection("mona@example.com");

    expect(host.textContent).not.toContain("on GitHub");
  });

  test("shows the environments error without sample rows when the list fails to load", async () => {
    routes = {
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": {
        status: 503,
        body: { error: "Scuttle Connect is unreachable." },
      },
    };

    const host = await renderSection("Scuttle Connect is unreachable.");

    expect(host.textContent).toContain("@octocat on GitHub");
    expect(host.textContent).not.toContain("workstation");
    expect(host.textContent).not.toContain("Last seen");
  });
});
