import { describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { HatchGroup } from "../../../src/components/settings/HatchGroup.tsx";
import {
  buttonByText,
  nextTask,
  renderComponent,
  requests,
  setRoutes,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const ROOT = "/api/hatch";
const ADDRESS = "https://hatch.example.com";
const ok = (body: unknown) => ({ status: 200, body });
const DISCONNECTED = { kind: "disconnected", error: null };
const APPROVING = {
  kind: "approving",
  address: ADDRESS,
  userCode: "BCDF-GHJK",
  approvalUrl: `${ADDRESS}/connect?code=BCDF-GHJK`,
};
const CONNECTED = { kind: "connected", address: ADDRESS, user: "ada", machine: null };
const SIZES = {
  sizes: [{ name: "small", cpu: "2", memory: "4Gi" }],
  defaultSize: "small",
};

const field = (label: string) => {
  const input = document.querySelector(`input[aria-label="${label}"]`);
  if (!(input instanceof HTMLInputElement)) throw new Error(`No ${label} field.`);

  return input;
};
const press = async (button: HTMLButtonElement | null | undefined) => {
  await act(async () => button?.click());
  await nextTask();
};
const bodiesSentTo = (url: string) =>
  requests.filter((entry) => entry.url === url && entry.body !== undefined).map((r) => r.body);

describe("HatchGroup", () => {
  test("connects, shows the code and opens hatch", async () => {
    const opened: unknown[] = [];
    const open = spyOn(window, "open").mockImplementation((url) => {
      opened.push(url);
      return null;
    });
    setRoutes({ [ROOT]: ok(DISCONNECTED) });
    const host = await renderComponent(HatchGroup, "Make machines on a hatch server");
    await typeInto(field("hatch address"), ADDRESS);
    setRoutes({ [ROOT]: ok(APPROVING), [`${ROOT}/connect`]: ok(APPROVING) });
    await press(buttonByText(host, "Connect"));

    await waitForText(host, "BCDF-GHJK");
    expect(bodiesSentTo(`${ROOT}/connect`)).toEqual([{ address: ADDRESS }]);
    expect(opened).toEqual([APPROVING.approvalUrl]);
    open.mockRestore();
  });

  test("creates a machine and shows its progress", async () => {
    setRoutes({ [ROOT]: ok(CONNECTED), [`${ROOT}/sizes`]: ok(SIZES) });
    const host = await renderComponent(HatchGroup, "Signed in as ada");
    await press(buttonByText(host, "New machine"));
    await waitForText(host, "small · 2 CPU · 4Gi");
    await typeInto(field("Name"), "API work");
    await press(buttonByText(host, "Create machine"));
    expect(host.textContent).toContain("lowercase letters");

    const creating = {
      ...CONNECTED,
      machine: { kind: "creating", name: "api-work", progress: "Installing Scuttle" },
    };
    setRoutes({
      [ROOT]: ok(creating),
      [`${ROOT}/sizes`]: ok(SIZES),
      [`${ROOT}/machines`]: ok(creating),
    });
    await typeInto(field("Name"), "api-work");
    await press(buttonByText(host, "Create machine"));
    await waitForText(host, "Installing Scuttle");
    expect(bodiesSentTo(`${ROOT}/machines`)).toEqual([{ name: "api-work" }]);
    expect(document.querySelector("form")).toBeNull();
  });

  test("shows why a machine isn't ready, and that a connection ended", async () => {
    const failed = { kind: "failed", name: "api-work", message: "hatch says: link GitHub." };
    setRoutes({
      [ROOT]: ok({ ...CONNECTED, machine: failed }),
      [`${ROOT}/sizes`]: { status: 400, body: { error: "Connect again." } },
    });
    const host = await renderComponent(HatchGroup, "hatch says: link GitHub.");
    expect(buttonByText(host, "Try again")).toBeDefined();

    setRoutes({
      [ROOT]: ok({ kind: "expired", address: ADDRESS, error: null }),
      [`${ROOT}/machines/retry`]: { status: 400, body: { error: "Connect again." } },
    });
    await press(buttonByText(host, "Try again"));
    await waitForText(host, "hatch no longer accepts this connection.");
    expect(field("hatch address").value).toBe(ADDRESS);
  });
});
