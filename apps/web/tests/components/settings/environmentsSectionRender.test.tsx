import { describe, expect, test } from "bun:test";
import { act } from "react";
import { EnvironmentsSection } from "../../../src/components/settings/EnvironmentsSection.tsx";
import {
  BUILD_BOX,
  buttonByText,
  buttonNamed,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const renderSection = (settledText: string) => renderComponent(EnvironmentsSection, settledText);

const openLinkDialog = async (host: HTMLElement) => {
  await act(async () => buttonByText(host, "Link environment")?.click());
  await waitForText(document.body, "Enter the pairing code");
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (dialog === null) throw new Error("The link dialog did not open.");

  return dialog;
};

const codeInput = (dialog: HTMLElement) => {
  const input = dialog.querySelector('input[aria-label="Pairing code"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("No pairing code input.");

  return input;
};

describe("EnvironmentsSection", () => {
  test("shows This machine and a Sign in action in guest mode", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });

    const host = await renderSection("Sign in to link machines");

    expect(host.textContent).toContain("Agents run only on your machines.");
    expect(host.textContent).toContain("This machine");
    expect(buttonByText(host, "Sign in")).toBeDefined();
    expect(buttonByText(host, "Link environment")).toBeUndefined();
    expect(host.textContent).not.toContain("curl -fsSL");
    expect(host.querySelector('button[aria-label^="Unpair"]')).toBeNull();
  });

  test("lists This machine first and linked machines with platform, version, and Unpair", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
    });

    const host = await renderSection("build-box");

    expect(host.textContent).toContain("This machine");
    expect(host.textContent).toContain("build-box");
    expect(host.textContent).toContain("macOS · arm64 · v0.2.0 · Online");
    expect(host.textContent).toContain("0 agents · 0 threads");
    expect(buttonNamed(host, "Unpair build-box")).not.toBeNull();
    expect(host.querySelector('button[aria-label^="Unpair This"]')).toBeNull();
    expect(buttonNamed(host, "Remove build-box")).toBeNull();
    expect(host.textContent).not.toContain("curl -fsSL");
  });

  test("helps a one-machine account link another machine", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
    });

    const host = await renderSection("Link another machine to move work between them.");

    expect(host.textContent).toContain("This machine");
    const linkButtons = [...host.querySelectorAll("button")].filter((button) =>
      button.textContent?.includes("Link"),
    );
    expect(linkButtons.some((button) => button.textContent?.includes("Link environment"))).toBe(
      true,
    );
  });

  test("shows the list error while keeping This machine", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": {
        status: 503,
        body: { error: "Scuttle Connect is unreachable." },
      },
    });

    const host = await renderSection("Scuttle Connect is unreachable.");

    expect(host.textContent).toContain("This machine");
    expect(host.textContent).not.toContain("workstation");
    expect(host.textContent).not.toContain("Last seen");
  });

  test("the link dialog shows the install command, switches to scuttle pair, and links a code", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
      "/api/cloud/pair/approve": { status: 200, body: { environment: BUILD_BOX } },
    });
    const host = await renderSection("Link environment");
    const dialog = await openLinkDialog(host);

    const command = () => dialog.querySelector('code[aria-label="Install command"]')?.textContent;
    expect(command()).toBe("curl -fsSL https://api.usescuttle.com/install.sh | sh && scuttle pair");
    const installed = [...dialog.querySelectorAll<HTMLElement>('[role="radio"]')].find(
      (radio) => radio.textContent === "Already installed",
    );
    await act(async () => installed?.click());
    expect(command()).toBe("scuttle pair");

    await typeInto(codeInput(dialog), "k7qd3mxh");
    expect(codeInput(dialog).value).toBe("K7QD-3MXH");
    await act(async () => dialog.querySelector("form")?.requestSubmit());
    await waitForText(dialog, "Linked build-box.");

    expect(requests.find((request) => request.url === "/api/cloud/pair/approve")?.body).toEqual({
      code: "K7QD-3MXH",
    });
  });

  test("the link dialog rejects a short code without calling Connect", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [] } },
    });
    const host = await renderSection("Link environment");
    const dialog = await openLinkDialog(host);

    await typeInto(codeInput(dialog), "K7QD");
    await act(async () => dialog.querySelector("form")?.requestSubmit());

    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("8-character code");
    expect(requests.some((request) => request.url === "/api/cloud/pair/approve")).toBe(false);
  });
});
