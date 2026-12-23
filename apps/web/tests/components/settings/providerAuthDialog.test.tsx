import { beforeEach, describe, expect, test } from "bun:test";
import { createScuttleProviderAuthApi } from "@scuttle/client-runtime";
import type { ProviderLoginState, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useState } from "react";
import { ProviderAuthDialog } from "../../../src/components/settings/ProviderAuthDialog.tsx";
import {
  buttonByText,
  buttonNamed,
  inputLabelled,
  renderComponent,
  typeInto,
  useCloudSettingsHarness,
  waitForGone,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const LOGIN_URL = "/api/provider-auth/codex/login";
const POLL_MS = 15;
const QUIET_MS = POLL_MS * 10;
const sessionUrl = (id: string) => `${LOGIN_URL}/${id}`;

const CODEX: ProviderSnapshot = {
  id: ProviderId.make("codex"),
  kind: "codex",
  name: "Codex",
  enabled: true,
  status: "unauthenticated",
  binaryPath: "codex",
  launchArgs: "",
  models: [],
  checkedAt: "2026-12-07T10:00:00.000Z",
};

const AWAITING: ProviderLoginState = {
  kind: "awaiting_user",
  url: "https://auth.openai.com/device",
  code: "WXYZ-1234",
  acceptsCode: false,
  message: "Enter the code in your browser.",
};

let calls: Array<{
  readonly method: string;
  readonly url: string;
  readonly body: string | undefined;
}> = [];
let pollStates: Array<ProviderLoginState | { readonly status: number }> = [];
let opened: Array<string> = [];
let statusChanges = 0;
let started = 0;
let closeAfterConnectedMs = 60_000;
let restingState: ProviderLoginState = AWAITING;

const session = (id: string, state: ProviderLoginState) => ({
  id,
  providerId: "codex",
  startedAt: "2026-12-07T10:00:00.000Z",
  expiresAt: "2026-12-07T10:10:00.000Z",
  state,
});

const reply = (id: string, state: ProviderLoginState) =>
  new Response(JSON.stringify(session(id, state)), { status: 200 });

const routeLogin = async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const url = String(input);
  const body = typeof init?.body === "string" ? init.body : undefined;
  calls.push({ method, url, body });
  if (url === LOGIN_URL && method === "POST") {
    started += 1;
    return reply(`login_${started}`, AWAITING);
  }
  const id = url.startsWith(`${LOGIN_URL}/`) ? url.slice(LOGIN_URL.length + 1) : null;
  if (id === null) return new Response("", { status: 404 });
  if (id.endsWith("/code")) {
    return new Response(JSON.stringify({ error: "That code has expired." }), { status: 400 });
  }
  if (method === "DELETE") return reply(id, { kind: "cancelled" });
  const next = pollStates.shift() ?? restingState;
  if ("status" in next) return new Response(JSON.stringify({ error: "nope" }), next);

  return reply(id, next);
};

function Harness() {
  const [open, setOpen] = useState(true);

  return (
    <ProviderAuthDialog
      provider={CODEX}
      open={open}
      onOpenChange={setOpen}
      onStatusChange={() => {
        statusChanges += 1;
      }}
      pollMs={POLL_MS}
      closeAfterConnectedMs={closeAfterConnectedMs}
    />
  );
}

const cancelUrls = () => calls.filter((call) => call.method === "DELETE").map((call) => call.url);
const cancels = () => cancelUrls().length;
const polls = () => calls.filter((call) => call.method === "GET").length;
const pollUrls = () => calls.filter((call) => call.method === "GET").map((call) => call.url);
const hasText = (text: string) => document.body.textContent?.includes(text) === true;

const waitFor = async (check: () => boolean, label: string) => {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline && !check()) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 25)));
  }
  if (!check()) throw new Error(`Timed out waiting for ${label}.`);
};

describe("provider sign-in dialog", () => {
  beforeEach(() => {
    calls = [];
    pollStates = [];
    opened = [];
    statusChanges = 0;
    started = 0;
    closeAfterConnectedMs = 60_000;
    restingState = AWAITING;
    globalThis.fetch = Object.assign(routeLogin, { preconnect: globalThis.fetch.preconnect });
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
  });

  test("shows the device code, opens the browser once, and cancels its own session on Cancel", async () => {
    await renderComponent(Harness, "");
    await waitForText(document.body, "WXYZ-1234");
    await waitFor(() => polls() >= 2, "two polls");

    expect(opened).toEqual(["https://auth.openai.com/device"]);
    expect(document.body.textContent).toContain("Enter this code on auth.openai.com");

    await act(async () => buttonByText(document.body, "Cancel")?.click());
    await waitForGone('[role="dialog"]');
    await waitFor(() => cancels() === 1, "the cancel request");
    expect(cancelUrls()).toEqual([sessionUrl("login_1")]);
    expect(new Set(pollUrls())).toEqual(new Set([sessionUrl("login_1")]));

    const pollsAtClose = polls();
    await act(async () => new Promise((resolve) => setTimeout(resolve, QUIET_MS)));
    expect(polls()).toBe(pollsAtClose);
  });

  test("stops polling once connected and does not cancel the finished login", async () => {
    pollStates = [{ kind: "verifying" }, { kind: "connected" }];
    await renderComponent(Harness, "");
    await waitFor(() => hasText("Connected to Codex"), "the connected state");

    expect(statusChanges).toBe(1);
    await act(async () => buttonByText(document.body, "Done")?.click());
    await waitForGone('[role="dialog"]');

    expect(cancels()).toBe(0);
    expect(polls()).toBe(2);
  });

  test("closes itself after the connected pause without cancelling the login", async () => {
    closeAfterConnectedMs = 20;
    pollStates = [{ kind: "connected" }];
    await renderComponent(Harness, "");
    await waitForGone('[role="dialog"]');

    expect(statusChanges).toBe(1);
    expect(cancels()).toBe(0);
    expect(polls()).toBe(1);
  });

  test("closing while the CLI verifies does not cancel the login", async () => {
    restingState = { kind: "verifying" };
    await renderComponent(Harness, "");
    await waitFor(() => hasText("Confirming your Codex account"), "the verifying state");

    await act(async () => buttonByText(document.body, "Cancel")?.click());
    await waitForGone('[role="dialog"]');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(cancels()).toBe(0);
  });

  test("a pasted callback URL is submitted and a rejection stays beside the field", async () => {
    const callback = "http://localhost:1455/callback?code=abc&state=xyz";
    restingState = { ...AWAITING, code: null, acceptsCode: true };
    await renderComponent(Harness, "");
    await waitFor(() => hasText("Paste the code from the browser"), "the code field");
    const input = inputLabelled(document.body, "Paste the code from the browser");

    expect(document.activeElement).toBe(input);
    await typeInto(input, ` ${callback} `);
    await act(async () => buttonByText(document.body, "Submit")?.click());
    await waitFor(() => input.getAttribute("aria-invalid") === "true", "the rejection");

    const submitted = calls.find((call) => call.url === `${sessionUrl("login_1")}/code`);
    expect(submitted?.body).toBe(JSON.stringify({ code: callback }));
    expect(input.value).toBe(` ${callback} `);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });

  test("the provider's instructions show when it gives no link to open", async () => {
    restingState = { ...AWAITING, url: null, code: null, acceptsCode: true };
    await renderComponent(Harness, "");

    await waitFor(() => hasText("Enter the code in your browser."), "the instructions");
  });

  test("the sign-in link can be opened again or copied", async () => {
    const written: Array<string> = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          written.push(text);
        },
      },
    });
    await renderComponent(Harness, "");
    await waitForText(document.body, "WXYZ-1234");

    await act(async () => buttonNamed(document.body, "Copy link")?.click());
    await act(async () => buttonByText(document.body, "Open browser")?.click());

    expect(written).toEqual(["https://auth.openai.com/device"]);
    expect(opened).toEqual(["https://auth.openai.com/device", "https://auth.openai.com/device"]);
  });

  test("a failed login explains itself and keeps the CLI output readable", async () => {
    pollStates = [{ kind: "failed", reason: "exited", message: "token endpoint returned 403" }];
    await renderComponent(Harness, "");
    await waitFor(() => hasText("The Codex CLI stopped before sign-in finished."), "the failure");

    expect(hasText("token endpoint returned 403")).toBe(true);
    expect(buttonByText(document.body, "Try again")).toBeDefined();
  });

  test("a stale attempt closed by Try again never cancels the newer session", async () => {
    pollStates = [{ status: 500 }];
    await renderComponent(Harness, "");
    await waitFor(() => buttonByText(document.body, "Try again") !== undefined, "the failure");

    await act(async () => buttonByText(document.body, "Try again")?.click());
    await waitFor(() => started === 2 && hasText("WXYZ-1234"), "the second session");
    expect(cancelUrls()).toEqual([sessionUrl("login_1")]);

    await act(async () => buttonByText(document.body, "Cancel")?.click());
    await waitForGone('[role="dialog"]');
    await waitFor(() => cancels() === 2, "the second cancel");

    expect(cancelUrls()).toEqual([sessionUrl("login_1"), sessionUrl("login_2")]);
  });

  test("a replaced session stops polling and asks for a status refresh", async () => {
    pollStates = [{ status: 409 }];
    await renderComponent(Harness, "");
    await waitFor(() => hasText("replaced this one"), "the replaced state");
    const pollsAtReplace = polls();
    await act(async () => new Promise((resolve) => setTimeout(resolve, QUIET_MS)));

    expect(polls()).toBe(pollsAtReplace);
    expect(statusChanges).toBe(1);
    expect(buttonByText(document.body, "Try again")).toBeDefined();
  });

  test("targets a remote environment authApi and passes remote: true when signing in remotely", async () => {
    const remotePrefix = "/api/environments/env_mac/proxy";
    const remoteAuthApi = createScuttleProviderAuthApi(remotePrefix);
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        const url = String(input);
        const body = typeof init?.body === "string" ? init.body : undefined;
        calls.push({ method, url, body });
        if (url === `${remotePrefix}${LOGIN_URL}` && method === "POST") {
          return reply("remote_1", { kind: "connected" });
        }
        return new Response("", { status: 404 });
      },
      { preconnect: globalThis.fetch.preconnect },
    );

    function RemoteHarness() {
      const [open, setOpen] = useState(true);
      return (
        <ProviderAuthDialog
          provider={CODEX}
          authApi={remoteAuthApi}
          remote
          open={open}
          onOpenChange={setOpen}
          onStatusChange={() => {
            statusChanges += 1;
          }}
          pollMs={POLL_MS}
          closeAfterConnectedMs={60_000}
        />
      );
    }

    await renderComponent(RemoteHarness, "");
    await waitFor(() => hasText("Connected to Codex"), "the remote connected state");
    expect(calls[0]).toEqual({
      method: "POST",
      url: `${remotePrefix}${LOGIN_URL}`,
      body: JSON.stringify({ remote: true }),
    });
  });
});
