import { describe, expect, test } from "bun:test";
import { act } from "react";
import { SshEnvironmentsGroup } from "../../../src/components/settings/SshEnvironmentsGroup.tsx";
import {
  buttonByText,
  buttonNamed,
  nextTask,
  renderComponent,
  requests,
  setRoutes,
  SSH_HOST,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const LIST = "/api/ssh-environments";
const ONE = `${LIST}/ssh_1`;
const CONFIG_HOSTS = `${LIST}/config-hosts`;
const listing = (...environments: ReadonlyArray<unknown>) => ({
  status: 200,
  body: { environments },
});
const FAILED = {
  ...SSH_HOST,
  environment: { ...SSH_HOST.environment, status: "offline" },
  state: { kind: "failed", reason: "auth", message: "SSH login to dev@devbox failed." },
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
const hostOptions = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const optionNames = () => hostOptions().map((option) => option.textContent);
const bodiesSentTo = (url: string) =>
  requests.filter((entry) => entry.url === url && entry.body !== undefined).map((r) => r.body);

describe("SshEnvironmentsGroup", () => {
  test("adds a host from the form and keeps the form open when the login fails", async () => {
    setRoutes({ [LIST]: listing() });
    const host = await renderComponent(SshEnvironmentsGroup, "Run agents on a Linux or macOS");
    await press(buttonByText(host, "Add SSH host"));

    await press(buttonByText(host, "Add host"));
    expect(host.textContent).toContain("Enter a host");
    expect(bodiesSentTo(LIST)).toEqual([]);

    await typeInto(field("SSH target"), "dev@devbox");
    setRoutes({ [LIST]: { status: 502, body: { error: "Permission denied (publickey)." } } });
    await press(buttonByText(host, "Add host"));
    await waitForText(host, "Permission denied (publickey).");
    expect(field("SSH target").value).toBe("dev@devbox");
    expect(bodiesSentTo(LIST)).toEqual([{ label: "dev@devbox", target: "dev@devbox" }]);
  });

  test("fills the form from a host in the SSH config, which supplies the port and key", async () => {
    const hosts = [
      { alias: "gpu", address: "dev@10.0.0.7" },
      { alias: "pi", address: "pi" },
    ];
    setRoutes({ [LIST]: listing(), [CONFIG_HOSTS]: { status: 200, body: { hosts } } });
    const host = await renderComponent(SshEnvironmentsGroup, "Run agents on a Linux or macOS");
    await press(buttonByText(host, "Add SSH host"));
    await waitForText(host, "Choose from your SSH config");
    expect(host.textContent).toContain("2 hosts");

    await typeInto(field("Port (optional)"), "99999");
    await press(buttonByText(host, "Add host"));
    expect(host.textContent).toContain("Enter a host");

    await press(buttonByText(host, "Choose from your SSH config"));
    expect(optionNames()).toEqual(["gpudev@10.0.0.7", "pi"]);
    const search = document.querySelector('input[placeholder="Search by name or address"]');
    if (!(search instanceof HTMLInputElement)) throw new Error("No search field.");
    await typeInto(search, "10.0.0.7");
    expect(optionNames()).toEqual(["gpudev@10.0.0.7"]);
    await act(async () => hostOptions()[0]?.click());
    await nextTask();
    expect(field("Name").value).toBe("gpu");
    expect(host.textContent).not.toContain("Enter a host");
    expect(buttonNamed(host, "Host from your SSH config: gpu")).not.toBeNull();

    await press(buttonByText(host, "Add host"));
    expect(bodiesSentTo(LIST)).toEqual([{ label: "gpu", target: "gpu" }]);
  });

  test("offers no suggestions when the SSH config has none, or when editing", async () => {
    setRoutes({ [LIST]: listing(SSH_HOST), [CONFIG_HOSTS]: { status: 200, body: { hosts: [] } } });
    const host = await renderComponent(SshEnvironmentsGroup, "devbox");
    await press(buttonNamed(host, "Edit devbox"));
    expect(requests.some((entry) => entry.url === CONFIG_HOSTS)).toBe(false);

    await press(buttonByText(host, "Add SSH host"));
    expect(requests.some((entry) => entry.url === CONFIG_HOSTS)).toBe(true);
    expect(host.textContent).not.toContain("your SSH config");
  });

  test("shows the address and platform, and edits the saved host in place", async () => {
    setRoutes({ [LIST]: listing(SSH_HOST), [ONE]: { status: 200, body: SSH_HOST } });
    const host = await renderComponent(SshEnvironmentsGroup, "devbox");
    expect(host.textContent).toContain("dev@devbox:2222 · Linux · x64 · v0.2.0");
    expect(host.textContent).toContain("Online");
    expect(buttonNamed(host, "Reconnect devbox")).toBeNull();

    await press(buttonNamed(host, "Edit devbox"));
    expect(field("Port (optional)").value).toBe("2222");
    await typeInto(field("Name"), "Build server");
    await press(buttonByText(host, "Save"));
    expect(bodiesSentTo(ONE)).toEqual([
      { label: "Build server", target: "dev@devbox", port: 2222 },
    ]);
  });

  test("explains a failed connection and reconnects on request", async () => {
    setRoutes({
      [LIST]: listing(FAILED),
      [`${ONE}/reconnect`]: { status: 200, body: SSH_HOST },
    });
    const host = await renderComponent(SshEnvironmentsGroup, "SSH login to dev@devbox failed.");
    setRoutes({
      [LIST]: listing(SSH_HOST),
      [`${ONE}/reconnect`]: { status: 200, body: SSH_HOST },
    });
    await press(buttonNamed(host, "Reconnect devbox"));
    await waitForText(host, "Online");
    expect(host.textContent).not.toContain("SSH login to dev@devbox failed.");
  });

  test("sets a host to connect only when used, and connects to it on request", async () => {
    const idle = {
      ...SSH_HOST,
      environment: { ...SSH_HOST.environment, status: "idle" },
      ssh: { ...SSH_HOST.ssh, connectOnDemand: true },
      state: { kind: "idle" },
    };
    const checkbox = () => {
      const [found] = [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')];
      if (found === undefined) throw new Error("No checkbox.");
      return found;
    };
    const toggle = async () => {
      await act(async () => checkbox().click());
      await nextTask();
    };
    setRoutes({ [LIST]: listing(SSH_HOST), [ONE]: { status: 200, body: idle } });
    const host = await renderComponent(SshEnvironmentsGroup, "devbox");
    await press(buttonNamed(host, "Edit devbox"));
    expect(checkbox().getAttribute("aria-checked")).toBe("false");
    await toggle();
    setRoutes({ [LIST]: listing(idle), [ONE]: { status: 200, body: idle } });
    await press(buttonByText(host, "Save"));
    await waitForText(host, "Connects when used");
    expect(bodiesSentTo(ONE)).toEqual([{ ...SSH_HOST.ssh, connectOnDemand: true }]);

    await press(buttonNamed(host, "Edit devbox"));
    expect(checkbox().getAttribute("aria-checked")).toBe("true");
    await toggle();
    await press(buttonByText(host, "Save"));
    expect(bodiesSentTo(ONE)[1]).toEqual(SSH_HOST.ssh);

    setRoutes({
      [LIST]: listing(SSH_HOST),
      [`${ONE}/reconnect`]: { status: 200, body: SSH_HOST },
    });
    await press(buttonNamed(host, "Connect devbox"));
    await waitForText(host, "Online");
  });

  test("asks before removing a host", async () => {
    setRoutes({ [LIST]: listing(SSH_HOST), [ONE]: { status: 204 } });
    const host = await renderComponent(SshEnvironmentsGroup, "devbox");
    await press(buttonNamed(host, "Remove devbox"));
    await waitForText(document.body, "Remove devbox?");
    expect(requests.some((entry) => entry.url === ONE)).toBe(false);

    setRoutes({ [LIST]: listing(), [ONE]: { status: 204 } });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
    if (dialog === null) throw new Error("The confirmation did not open.");
    await press(buttonByText(dialog, "Remove"));
    await waitForText(host, "Run agents on a Linux or macOS");
    expect(requests.some((entry) => entry.url === ONE)).toBe(true);
  });
});
