import { beforeEach, describe, expect, test } from "bun:test";
import type { ProviderLoginState, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { act, useState } from "react";
import { ProviderAuthDialog } from "../../../src/components/settings/ProviderAuthDialog.tsx";
import {
  buttonByText,
  renderComponent,
  useCloudSettingsHarness,
  waitForGone,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const LOGIN_URL = "/api/provider-auth/codex/login";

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

let calls: Array<{ readonly method: string; readonly url: string }> = [];
let pollStates: Array<ProviderLoginState> = [];
let opened: Array<string> = [];
let connectedCount = 0;

const session = (state: ProviderLoginState) => ({
  id: "login_1",
  providerId: "codex",
  startedAt: "2026-12-07T10:00:00.000Z",
  expiresAt: "2026-12-07T10:10:00.000Z",
  state,
});

const reply = (state: ProviderLoginState) =>
  new Response(JSON.stringify(session(state)), { status: 200 });

const routeLogin = async (input: RequestInfo | URL, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  const url = String(input);
  calls.push({ method, url });
  if (url !== LOGIN_URL) return new Response("", { status: 404 });
  if (method === "POST") return reply(AWAITING);
  if (method === "DELETE") return reply({ kind: "cancelled" });

  return reply(pollStates.shift() ?? AWAITING);
};

function Harness() {
  const [open, setOpen] = useState(true);

  return (
    <ProviderAuthDialog
      provider={CODEX}
      open={open}
      onOpenChange={setOpen}
      onConnected={() => {
        connectedCount += 1;
      }}
    />
  );
}

const cancels = () => calls.filter((call) => call.method === "DELETE").length;
const polls = () => calls.filter((call) => call.method === "GET").length;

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
    connectedCount = 0;
    globalThis.fetch = Object.assign(routeLogin, { preconnect: globalThis.fetch.preconnect });
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
  });

  test("shows the device code, opens the browser once, and cancels the login on Cancel", async () => {
    await renderComponent(Harness, "");
    await waitForText(document.body, "WXYZ-1234");
    await waitFor(() => polls() >= 2, "two polls");

    expect(opened).toEqual(["https://auth.openai.com/device"]);
    expect(document.body.textContent).toContain("Opens auth.openai.com");

    await act(async () => buttonByText(document.body, "Cancel")?.click());
    await waitForGone('[role="dialog"]');
    await waitFor(() => cancels() === 1, "the cancel request");

    const pollsAtClose = polls();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1_200)));
    expect(polls()).toBe(pollsAtClose);
  });

  test("stops polling once connected and does not cancel the finished login", async () => {
    pollStates = [{ kind: "verifying" }, { kind: "connected" }];
    await renderComponent(Harness, "");
    await waitFor(
      () => document.body.textContent?.includes("Connected to Codex") === true,
      "the connected state",
    );

    expect(connectedCount).toBe(1);
    await act(async () => buttonByText(document.body, "Done")?.click());
    await waitForGone('[role="dialog"]');

    expect(cancels()).toBe(0);
    expect(polls()).toBe(2);
  });
});
