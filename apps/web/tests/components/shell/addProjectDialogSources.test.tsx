import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act } from "react";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import {
  buttonByText,
  nextTask,
  radioByText,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  switchNamed,
  typeInto,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";
import {
  DAYLIGHT,
  DAYLIGHT_ID,
  installRoute,
  LOCAL_PROJECT,
  READY_VIEW,
} from "../../support/cloudProjectsFixtures.ts";

type DialogModule = typeof import("../../../src/components/shell/AddProjectDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  projects: [
    { ...LOCAL_PROJECT, id: ProjectId.make("proj-obsidian"), path: "/home/ada/code/obsidian" },
  ],
};

let dialog: DialogModule;
let originalWorkspace: object;

useCloudSettingsHarness();

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({
      addProject: () => Promise.reject(new Error("unused")),
      listDirectory: async () => ({ path: "/home/ada", parentPath: "/home", entries: [] }),
    }),
  }));
  dialog = await import("../../../src/components/shell/AddProjectDialog.tsx");
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
});

const renderDialog = async () => {
  const added: Project[] = [];
  const closed: boolean[] = [];
  const Harness = () => (
    <dialog.AddProjectDialog
      open
      onOpenChange={(open) => closed.push(!open)}
      onAdded={(project) => added.push(project)}
    />
  );
  await renderComponent(Harness, "");
  await waitForText(document.body, "Local folder");

  return { added, closed };
};

const pickSource = async (label: string) => {
  await act(async () => radioByText(document.body, label)?.click());
};

const fieldInput = (label: string) => {
  const field = [...document.querySelectorAll("label")].find((el) =>
    el.textContent?.startsWith(label),
  );
  const input = field?.querySelector("input");
  if (!(input instanceof HTMLInputElement)) throw new Error(`No field labelled ${label}.`);

  return input;
};

const exactButton = (text: string) =>
  [...document.querySelectorAll("button")].find((button) => button.textContent === text);

describe("AddProjectDialog sources", () => {
  test("installs a synced project that isn't on this machine from Scuttle Connect", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": { status: 200, body: READY_VIEW },
      [installRoute(DAYLIGHT_ID)]: {
        status: 200,
        body: { project: LOCAL_PROJECT, cloudProject: DAYLIGHT, action: "cloned" },
      },
    });
    const { added, closed } = await renderDialog();

    await pickSource("Scuttle Connect");
    await waitForText(document.body, "acme/daylight");
    const options = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent);
    expect(options).toEqual(["daylightacme/daylight"]);
    expect(fieldInput("Clone into").value).toBe("/home/ada/code/daylight");

    await act(async () => exactButton("Install")?.click());
    for (let task = 0; task < 20 && added.length === 0; task++) await nextTask();

    expect(added.map((project) => project.path)).toEqual(["/home/ada/code/daylight"]);
    expect(closed).toContain(true);
    expect(requests.find((entry) => entry.url === installRoute(DAYLIGHT_ID))?.body).toEqual({
      destinationDir: "/home/ada/code/daylight",
    });
  });

  test("clones a repository from owner/repo beside existing projects and syncs it", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/projects": {
        status: 200,
        body: {
          kind: "installed",
          project: LOCAL_PROJECT,
          cloudProject: DAYLIGHT,
          action: "cloned",
          synced: true,
        },
      },
    });
    const { added } = await renderDialog();

    await pickSource("Git URL");
    await typeInto(fieldInput("Repository"), "acme/daylight");
    expect(fieldInput("Clone into").value).toBe("/home/ada/code/daylight");
    expect(
      switchNamed(document.body, "Sync to Scuttle Connect")?.getAttribute("aria-checked"),
    ).toBe("true");

    await act(async () => exactButton("Clone project")?.click());
    for (let task = 0; task < 20 && added.length === 0; task++) await nextTask();

    expect(added).toHaveLength(1);
    expect(requests.find((entry) => entry.body !== undefined)?.body).toEqual({
      repoUrl: "acme/daylight",
      install: true,
      sync: true,
      destinationDir: "/home/ada/code/daylight",
    });
  });

  test("rejects an unsafe Git URL and asks to sign in before syncing or installing", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    await renderDialog();

    await pickSource("Git URL");
    await typeInto(fieldInput("Repository"), "--upload-pack=evil");
    expect(document.body.textContent).toContain("can't start with “-”");
    expect(exactButton("Clone project")?.hasAttribute("disabled")).toBe(true);
    expect(
      switchNamed(document.body, "Sync to Scuttle Connect")?.hasAttribute("data-disabled"),
    ).toBe(true);

    await pickSource("Scuttle Connect");
    await waitForText(document.body, "Sign in under Settings → Connect & Account");
    expect(buttonByText(document.body, "Install")?.hasAttribute("disabled")).toBe(true);
  });
});
