import { describe, expect, test } from "bun:test";
import { act } from "react";
import { EnvironmentsSection } from "../../../src/components/settings/EnvironmentsSection.tsx";
import {
  BUILD_BOX,
  buttonNamed,
  nextTask,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

useCloudSettingsHarness();

const NOW = new Date().toISOString();
const OFFLINE_BOX = {
  ...BUILD_BOX,
  id: "env_2",
  name: "studio-mac",
  status: "offline",
  lastSeenAt: NOW,
};
const providerUpdate = {
  id: "provider",
  kind: "provider",
  name: "Claude Code",
  state: "available",
};
const OVERVIEW = {
  local: {
    checkedAt: NOW,
    items: [
      {
        id: "scuttle",
        kind: "scuttle",
        name: "Scuttle",
        currentVersion: "0.2.0",
        latestVersion: "0.3.0",
        state: "available",
      },
    ],
  },
  installApp: false,
  remote: {
    kind: "ready",
    environments: [
      {
        ...BUILD_BOX,
        updates: { checkedAt: NOW, items: [providerUpdate] },
      },
      {
        ...OFFLINE_BOX,
        updates: { checkedAt: NOW, items: [providerUpdate] },
      },
    ],
  },
};

const renderSection = (settledText: string) => renderComponent(EnvironmentsSection, settledText);

const updateButtons = (host: HTMLElement) => [
  ...host.querySelectorAll<HTMLButtonElement>('button[aria-label^="Update "]'),
];

describe("Environments host rows", () => {
  test("shows recovery steps only for machines that never checked in after approval", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": {
        status: 200,
        body: {
          environments: [
            OFFLINE_BOX,
            {
              ...BUILD_BOX,
              status: "offline",
              createdAt: new Date(Date.now() - 60_000).toISOString(),
            },
          ],
        },
      },
    });
    const host = await renderSection("build-box");
    expect(host.textContent?.match(/scuttle status/g)).toHaveLength(1);
    expect(host.textContent).toContain("Last seen");
    expect(host.textContent).not.toContain("Connecting");
  });

  test("offers Update only for hosts with an update and disables it while offline", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": {
        status: 200,
        body: { environments: [BUILD_BOX, OFFLINE_BOX] },
      },
      "/api/updates/fleet": { status: 200, body: OVERVIEW },
      "/api/updates/environments/env_1": { status: 200, body: OVERVIEW },
      "/api/updates/environments/local": { status: 200, body: OVERVIEW },
    });
    const host = await renderSection("build-box");
    for (let tries = 0; tries < 50 && updateButtons(host).length < 3; tries += 1) {
      await nextTask();
    }

    const [selfUpdate, buildUpdate, offlineUpdate] = updateButtons(host);
    if (selfUpdate === undefined || buildUpdate === undefined || offlineUpdate === undefined) {
      throw new Error("Expected an Update button for each host.");
    }
    expect(buildUpdate.disabled).toBe(false);
    expect(offlineUpdate.disabled).toBe(true);
    expect(selfUpdate.disabled).toBe(false);
    expect(host.textContent).toContain("Last seen");

    await act(async () => buildUpdate.click());
    await nextTask();
    expect(requests.some((request) => request.url === "/api/updates/environments/env_1")).toBe(
      true,
    );

    await act(async () => selfUpdate.click());
    await nextTask();
    expect(requests.some((request) => request.url === "/api/updates/environments/local")).toBe(
      true,
    );
    expect(requests.some((request) => request.url === "/api/updates/environments/env_2")).toBe(
      false,
    );
  });

  test("confirms Unpair with host counts and never offers Unpair for This machine", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
      "/api/cloud/environments/env_1": { status: 200 },
    });
    const host = await renderSection("build-box");
    expect(host.querySelector('button[aria-label^="Unpair This"]')).toBeNull();

    await act(async () => buttonNamed(host, "Unpair build-box")?.click());
    await waitForText(document.body, "Unpair build-box?");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (dialog === null) throw new Error("The unpair dialog did not open.");
    expect(dialog.textContent).toContain("build-box hosts 0 agents and 0 threads.");
    expect(dialog.textContent).toContain("Run scuttle pair on it again to reconnect.");

    const confirm = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Unpair",
    );
    await act(async () => confirm?.click());
    await waitForText(host, "Unpaired build-box.");
    expect(requests.some((request) => request.url === "/api/cloud/environments/env_1")).toBe(true);
  });
});
