import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { DirectoryListing, DirectoryListingOptions, Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act } from "react";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import {
  BUILD_BOX,
  SSH_HOST,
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

const home: DirectoryListing = { path: "/home/ada", parentPath: "/home", entries: [] };
const listDirectory = mock(
  async (_path?: string, _options?: DirectoryListingOptions): Promise<DirectoryListing> => home,
);
const addProject = mock(async (_path: string, _id: string | null) => LOCAL_PROJECT);
beforeEach(() => {
  listDirectory.mockReset().mockResolvedValue(home);
  addProject.mockClear();
});

let dialog: DialogModule;
let originalWorkspace: object;

useCloudSettingsHarness();

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => ({
      addProject,
      listDirectory,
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

const selectMachine = async (name: string) => {
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label^="Environment:"]')?.click(),
  );
  await waitForText(document.body, name);
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((el) =>
    el.textContent?.includes(name),
  );
  await act(async () => item?.click());
  await nextTask();
};

const folders = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const key = (key: string) =>
  act(async () => {
    folders().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });

describe("linked folders", () => {
  beforeEach(async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
      "/api/ssh-environments": { status: 200, body: { environments: [SSH_HOST] } },
    });
    await renderDialog();
  });

  test("navigates Windows folders with arrows and Backspace, then adds a Git repo on the chosen machine", async () => {
    const root = "D:\\Users\\Ada";
    const path = root + "\\Code";
    const repo = path + "\\Orbit";
    listDirectory.mockImplementation(async (dir) =>
      dir === path
        ? { path, parentPath: root, entries: [{ path: repo, name: "Orbit", isGitRepo: true }] }
        : {
            path: root,
            parentPath: "D:\\Users",
            entries: [{ path, name: "Code", isGitRepo: false }],
          },
    );
    await selectMachine("devbox");
    expect(listDirectory).toHaveBeenCalledWith(undefined, { environmentId: "ssh_1" });
    await key("ArrowDown");
    await key("ArrowRight");
    await waitForText(document.body, "Orbit");
    expect(document.querySelector('[aria-current="location"]')?.textContent).toBe("Code");
    await key("Backspace");
    expect(listDirectory).toHaveBeenLastCalledWith(root, { environmentId: "ssh_1" });
    await typeInto(folders(), "cod");
    await key("Enter");
    await waitForText(document.body, "Orbit");
    await key("ArrowDown");
    await key("Enter");
    expect(addProject).toHaveBeenCalledWith(repo, "ssh_1");
  });

  test("keeps direct entry available when browsing fails", async () => {
    listDirectory.mockRejectedValue(new Error("Machine offline."));
    await selectMachine("build-box");
    await waitForText(document.body, "Machine offline.");
    await typeInto(folders(), "~/work");
    await key("Enter");
    expect(addProject).toHaveBeenCalledWith("~/work", "env_1");
  });

  test("ignores a late SSH home after switching machines and preserves a pasted path", async () => {
    const ssh = Promise.withResolvers<DirectoryListing>();
    const connect = Promise.withResolvers<DirectoryListing>();
    listDirectory.mockReturnValueOnce(ssh.promise).mockReturnValueOnce(connect.promise);
    await selectMachine("devbox");
    await waitForText(document.body, "Connecting over SSH");
    await selectMachine("build-box");
    await typeInto(folders(), "C:\\Work");
    await act(async () => {
      connect.resolve(home);
      ssh.resolve({
        ...home,
        path: "/stale",
        entries: [{ name: "Stale", path: "/stale/Stale", isGitRepo: false }],
      });
    });
    expect(folders().value).toBe("C:\\Work");
    await typeInto(folders(), "");
    await waitForText(document.body, "ada has no folders");
    await typeInto(folders(), "C:\\Work");
    await act(async () => exactButton("Add project")?.click());
    expect(addProject).toHaveBeenCalledWith("C:\\Work", "env_1");
  });

  test("ignores an older folder request after navigating again", async () => {
    await selectMachine("build-box");
    const pending = Promise.withResolvers<DirectoryListing>();
    listDirectory
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ ...home, path: "/empty" });
    await typeInto(folders(), "/slow");
    await key("Enter");
    await typeInto(folders(), "/empty");
    await key("Enter");
    await act(async () => pending.resolve({ ...home, path: "/slow" }));
    await waitForText(document.body, "empty has no folders");
    expect(document.body.textContent).not.toContain("slow");
  });
});
