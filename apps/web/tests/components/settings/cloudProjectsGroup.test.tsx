import { describe, expect, test } from "bun:test";
import { act } from "react";
import { CloudProjectsGroup } from "../../../src/components/settings/CloudProjectsGroup.tsx";
import {
  buttonByText,
  buttonNamed,
  nextTask,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";
import {
  DAYLIGHT,
  DAYLIGHT_ID,
  installRoute,
  LOCAL_PROJECT,
  OBSIDIAN_ID,
  READY_VIEW,
} from "../../support/cloudProjectsFixtures.ts";

useCloudSettingsHarness();

const renderGroup = (settledText: string) =>
  renderComponent(() => <CloudProjectsGroup />, settledText);

const inputNamed = (host: HTMLElement, name: string) => {
  const input = host.querySelector(`input[aria-label="${name}"]`);
  if (!(input instanceof HTMLInputElement)) throw new Error(`No input named ${name}.`);

  return input;
};

const exactButton = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent === text);

const rowOf = (host: HTMLElement, id: string) => {
  const row = host.querySelector<HTMLElement>(`[data-cloud-project="${id}"]`);
  if (row === null) throw new Error(`No row for ${id}.`);

  return row;
};

describe("CloudProjectsGroup", () => {
  test("lists installed and not-installed projects with the right actions", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": { status: 200, body: READY_VIEW },
    });

    const host = await renderGroup("daylight");

    const obsidian = rowOf(host, OBSIDIAN_ID);
    expect(obsidian.textContent).toContain("Installed");
    expect(obsidian.textContent).toContain("/home/ada/code/obsidian");
    expect(buttonByText(obsidian, "Install on this machine")).toBeUndefined();

    const daylight = rowOf(host, DAYLIGHT_ID);
    expect(daylight.textContent).toContain("Not installed");
    expect(daylight.textContent).toContain("acme/daylight");
    expect(buttonByText(host, "Sync now")).toBeDefined();
    expect(buttonByText(host, "Add by Git URL")).toBeDefined();
  });

  test("installs a project into the folder the user confirms", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": { status: 200, body: READY_VIEW },
      [installRoute(DAYLIGHT_ID)]: {
        status: 200,
        body: { project: LOCAL_PROJECT, cloudProject: DAYLIGHT, action: "cloned" },
      },
    });
    const host = await renderGroup("daylight");
    const daylight = rowOf(host, DAYLIGHT_ID);

    await act(async () => buttonByText(daylight, "Install on this machine")?.click());
    const folder = inputNamed(daylight, "Folder to clone daylight into");
    expect(folder.value).toBe("/home/ada/code/daylight");
    await typeInto(folder, "~/work/daylight");
    await act(async () => buttonByText(daylight, "Install")?.click());

    await waitForText(host, "Cloned daylight at /home/ada/code/daylight.");
    expect(requests.find((entry) => entry.url === installRoute(DAYLIGHT_ID))?.body).toEqual({
      destinationDir: "~/work/daylight",
    });
  });

  test("adds a repository by owner/repo and rejects a file:// remote before sending", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": { status: 200, body: READY_VIEW },
    });
    const host = await renderGroup("daylight");

    await act(async () => buttonByText(host, "Add by Git URL")?.click());
    const url = inputNamed(host, "Git repository URL");
    await typeInto(url, "file:///home/ada/repo.git");
    expect(host.textContent).toContain("file:// remotes can't be synced");
    expect(exactButton(host, "Add")?.hasAttribute("disabled")).toBe(true);

    await typeInto(url, "acme/beacon");
    await act(async () => exactButton(host, "Add")?.click());
    for (let task = 0; task < 20 && requests.every((entry) => entry.body === undefined); task++) {
      await nextTask();
    }

    expect(requests.find((entry) => entry.body !== undefined)).toEqual({
      url: "/api/cloud/projects",
      method: "POST",
      body: { repoUrl: "acme/beacon", sync: true },
    });
  });

  test("asks before removing a project from Scuttle Connect", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": { status: 200, body: READY_VIEW },
      [`/api/cloud/projects/${encodeURIComponent(OBSIDIAN_ID)}`]: { status: 204 },
    });
    const host = await renderGroup("daylight");

    await act(async () => buttonNamed(host, "Remove obsidian from Scuttle Connect")?.click());
    await waitForText(document.body, "Local folders and files stay where they are.");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    await act(async () => buttonByText(dialog ?? document.body, "Remove from cloud")?.click());

    await waitForText(host, "Removed obsidian from Scuttle Connect.");
  });

  test("explains when Scuttle Connect predates project sync", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": {
        status: 200,
        body: {
          kind: "unsupported",
          message: "Project sync needs the latest Scuttle Connect server.",
        },
      },
    });

    const host = await renderGroup("Project sync needs the latest Scuttle Connect server.");

    expect(host.textContent).toContain("Project sync isn’t available yet");
  });

  test("renders nothing while signed out", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });

    const host = await renderGroup("");
    for (let task = 0; task < 10; task++)
      await act(async () => new Promise((r) => setTimeout(r, 0)));

    expect(host.textContent).not.toContain("Cloud projects");
    expect(requests.some((entry) => entry.url === "/api/cloud/projects")).toBe(false);
  });
});
