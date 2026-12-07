import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { SshDeviceHostInput } from "@scuttle/contracts";
import { act } from "react";
import { filterSettingsGroups } from "../../src/components/settings/sectionSearch.ts";
import {
  EMPTY_SSH_FORM,
  parseSshForm,
  SSH_FAILURE_GUIDANCE,
} from "../../src/components/settings/sshHostForm.ts";

type FormModule = typeof import("../../src/components/settings/SshHostForm.tsx");
let form: FormModule;
let client: typeof import("react-dom/client");
let root: import("react-dom/client").Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  form = await import("../../src/components/settings/SshHostForm.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

describe("parseSshForm", () => {
  test("builds the add-host request and names the host after its target by default", () => {
    expect(parseSshForm({ ...EMPTY_SSH_FORM, target: " aidan@aidans-macbook-air " })).toEqual({
      kind: "ok",
      input: { label: "aidan@aidans-macbook-air", target: "aidan@aidans-macbook-air" },
    });
    expect(
      parseSshForm({
        label: "Studio",
        target: "mac-mini.local",
        port: "2222",
        identityFile: "~/.ssh/id_ed25519",
      }),
    ).toEqual({
      kind: "ok",
      input: {
        label: "Studio",
        target: "mac-mini.local",
        port: 2222,
        identityFile: "~/.ssh/id_ed25519",
      },
    });
  });

  test("rejects a missing or spaced target, a bad port, and an option-like key path", () => {
    const result = parseSshForm({
      label: "x".repeat(81),
      target: "aidan@ mac",
      port: "70000",
      identityFile: "-oProxyCommand=evil",
    });
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(Object.keys(result.errors).toSorted()).toEqual([
      "identityFile",
      "label",
      "port",
      "target",
    ]);
    expect(parseSshForm(EMPTY_SSH_FORM)).toMatchObject({
      kind: "invalid",
      errors: { target: "Enter a host, such as aidan@macbook-air.local." },
    });
    expect(parseSshForm({ ...EMPTY_SSH_FORM, target: "mac", port: "22.5" })).toMatchObject({
      kind: "invalid",
      errors: { port: "Port must be a whole number from 1 to 65535." },
    });
  });

  test("gives guidance for every SSH failure reason", () => {
    for (const message of Object.values(SSH_FAILURE_GUIDANCE))
      expect(message.length).toBeGreaterThan(10);
  });

  test("finds Settings → Devices when searching for simulator or ssh", () => {
    const ids = (query: string) =>
      filterSettingsGroups(query).flatMap((group) => group.sections.map((entry) => entry.id));
    expect(ids("simulator")).toContain("devices");
    expect(ids("ssh")).toContain("devices");
  });
});

const setValue = async (label: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (input === null) throw new Error(`No ${label} input`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const button = (text: string) => {
  const found = [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  if (found === undefined) throw new Error(`No ${text} button`);
  return found;
};

describe("SshHostForm", () => {
  test("shows field errors and does not add a machine when the target is empty", async () => {
    const onAdd = mock(async (_input: SshDeviceHostInput) => null);
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
    await act(async () =>
      root?.render(<form.SshHostForm onAdd={onAdd} onCancel={() => undefined} />),
    );

    await act(async () => button("Add machine").click());
    expect(onAdd).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Enter a host");

    await setValue("SSH target", "aidan@aidans-macbook-air");
    await setValue("Port (optional)", "22");
    await act(async () => button("Add machine").click());
    expect(onAdd).toHaveBeenCalledWith({
      label: "aidan@aidans-macbook-air",
      target: "aidan@aidans-macbook-air",
      port: 22,
    });
  });

  test("tests the connection without saving and shows the probe's guidance", async () => {
    const fetchMock = mock(async () =>
      Response.json({ kind: "failed", reason: "auth", message: "Permission denied (publickey)." }),
    );
    const original = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const onAdd = mock(async (_input: SshDeviceHostInput) => null);
      const host = document.createElement("div");
      document.body.append(host);
      root = client.createRoot(host);
      await act(async () =>
        root?.render(<form.SshHostForm onAdd={onAdd} onCancel={() => undefined} />),
      );
      await setValue("SSH target", "aidan@mac");
      await act(async () => button("Test connection").click());
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/devices/hosts/ssh/test");
      expect(JSON.parse(String(init.body))).toEqual({ label: "aidan@mac", target: "aidan@mac" });
      expect(document.body.textContent).toContain("Permission denied (publickey).");
      expect(document.body.textContent).toContain(SSH_FAILURE_GUIDANCE.auth);
      expect(onAdd).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("toolLine", () => {
  test("says whether the required version is installed and running without repeating it", async () => {
    const { toolLine } = await import("../../src/components/settings/DevicesSettingsTab.tsx");
    const tool = (installedVersions: ReadonlyArray<string>, runningVersion: string | null) => ({
      requiredVersion: "0.26.2",
      installedVersions,
      runningVersion,
    });

    expect(toolLine("hub", tool(["0.26.2"], "0.26.2"))).toBe("hub 0.26.2 · installed · running");
    expect(toolLine("hub", tool([], null))).toBe("hub 0.26.2 · not installed");
    expect(toolLine("hub", tool(["0.25.0"], "0.25.0"))).toBe(
      "hub 0.26.2 · installed 0.25.0 · running 0.25.0",
    );
    expect(toolLine("hub", undefined)).toBe("hub: unknown");
  });
});
