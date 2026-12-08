import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ServerFetchError } from "@scuttle/client-runtime";
import type { Project } from "@scuttle/contracts";
import {
  buttonNamed,
  click,
  clonedProject,
  fakeGitApi,
  githubRepo,
  githubStatus,
  installGitApiMock,
  mount,
  pressKey,
  settle,
  resetFakeGitApi,
  signedInGithub,
  typeInto,
  waitFor,
} from "../../support/gitApiHarness.tsx";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

const workspace: WorkspaceState = {
  ...createInitialWorkspaceState(),
  projects: [clonedProject("existing", "~/code/existing")],
};

type PickerModule = typeof import("../../../src/components/shell/GitHubRepoPicker.tsx");

const REPOS = [
  githubRepo("octocat/older", { pushedAt: "2026-11-01T00:00:00.000Z" }),
  githubRepo("octocat/scuttle", {
    pushedAt: "2026-12-07T00:00:00.000Z",
    description: "Local-first agent app",
    isPrivate: true,
  }),
  githubRepo("acme/widgets", { pushedAt: "2026-12-01T00:00:00.000Z" }),
];

let picker: PickerModule;
let restoreGitApi: () => Promise<void>;
let cleanup: (() => Promise<void>) | null = null;
let originalWorkspace: object;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  restoreGitApi = await installGitApiMock();
  originalWorkspace = { ...(await import(WORKSPACE)) };
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (state: WorkspaceState) => T) => selector(workspace),
  }));
  picker = await import("../../../src/components/shell/GitHubRepoPicker.tsx");
});

afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  resetFakeGitApi();
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
  await restoreGitApi();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async () => {
  const onAdded = mock((_project: Project) => {});
  const view = await mount(<picker.GitHubRepoPicker onAdded={onAdded} />);
  cleanup = view.unmount;
  const { container } = view;
  return {
    ...view,
    onAdded,
    rows: () => [...container.querySelectorAll('[role="option"]')],
    search: () =>
      container.querySelector<HTMLInputElement>('input[aria-label="Search GitHub repositories"]'),
    destination: () =>
      [...container.querySelectorAll<HTMLInputElement>("footer input")].at(0)?.value,
  };
};

const signedInWithRepos = () => {
  fakeGitApi.listForges.mockImplementation(async () => [signedInGithub()]);
  fakeGitApi.listGithubRepos.mockImplementation(async () => ({
    authSource: "oauth",
    items: REPOS,
  }));
};

describe("GitHubRepoPicker", () => {
  test("lists repositories by most recent push and defaults the clone path to the first", async () => {
    signedInWithRepos();
    const view = await render();
    await waitFor(() => view.rows().length === 3, "repository rows");

    const names = view.rows().map((row) => row.textContent);
    expect(names[0]).toContain("octocat/scuttle");
    expect(names[0]).toContain("Local-first agent app");
    expect(names[1]).toContain("acme/widgets");
    expect(names[2]).toContain("octocat/older");
    expect(view.rows()[0]?.querySelector('[aria-label="Private"]')).not.toBeNull();
    expect(view.rows()[0]?.getAttribute("aria-selected")).toBe("true");
    expect(view.destination()).toBe("~/code/scuttle");
  });

  test("sends only the settled search query to the server", async () => {
    signedInWithRepos();
    const view = await render();
    await waitFor(() => view.rows().length === 3, "repository rows");
    fakeGitApi.listGithubRepos.mockClear();

    await typeInto(view.search(), "s");
    await typeInto(view.search(), "sc");
    await typeInto(view.search(), "scut");
    await settle(50);
    expect(fakeGitApi.listGithubRepos).not.toHaveBeenCalled();

    await waitFor(() => fakeGitApi.listGithubRepos.mock.calls.length > 0, "debounced search");
    await settle(300);

    expect(fakeGitApi.listGithubRepos.mock.calls).toEqual([["scut"]]);
  });

  test("updates the clone path when the selection moves and keeps an edited parent folder", async () => {
    signedInWithRepos();
    const view = await render();
    await waitFor(() => view.rows().length === 3, "repository rows");

    await click(view.rows()[2]);
    expect(view.rows()[2]?.getAttribute("aria-selected")).toBe("true");
    expect(view.destination()).toBe("~/code/older");

    const destinationInput = view.container.querySelector<HTMLInputElement>("footer input");
    await typeInto(destinationInput, "~/src/older");
    await click(view.rows()[1]);
    expect(view.destination()).toBe("~/src/widgets");

    await pressKey(view.search(), "ArrowDown");
    expect(view.rows()[2]?.getAttribute("aria-selected")).toBe("true");
    expect(view.destination()).toBe("~/src/older");
  });

  test("clones the selected repository into the chosen path and reports the new project", async () => {
    signedInWithRepos();
    const project = clonedProject("widgets", "/home/octocat/code/widgets");
    fakeGitApi.cloneGithubRepo.mockImplementation(async () => project);
    const view = await render();
    await waitFor(() => view.rows().length === 3, "repository rows");

    await click(view.rows()[1]);
    await click(buttonNamed(view.container, "Clone & add"));
    await waitFor(() => view.onAdded.mock.calls.length > 0, "clone completion");

    expect(fakeGitApi.cloneGithubRepo).toHaveBeenCalledWith({
      fullName: "acme/widgets",
      destination: "~/code/widgets",
    });
    expect(view.onAdded).toHaveBeenCalledWith(project);
  });

  test("shows a clone failure inline and keeps the picker open", async () => {
    signedInWithRepos();
    fakeGitApi.cloneGithubRepo.mockImplementation(() =>
      Promise.reject(new Error("~/code/scuttle already exists and is not empty.")),
    );
    const view = await render();
    await waitFor(() => view.rows().length === 3, "repository rows");

    await click(buttonNamed(view.container, "Clone & add"));
    await waitFor(() => view.container.querySelector('[role="alert"]') !== null, "clone error");

    expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
      "already exists and is not empty",
    );
    expect(view.onAdded).not.toHaveBeenCalled();
  });

  test("prompts for sign-in when the server says GitHub is not signed in, then loads repositories", async () => {
    fakeGitApi.listForges.mockImplementation(async () => [
      githubStatus({ connected: true, authSource: "gh-cli", oauthAvailable: false }),
    ]);
    let signedIn = false;
    fakeGitApi.listGithubRepos.mockImplementation(async () => {
      if (signedIn) return { authSource: "token", items: REPOS };
      throw new ServerFetchError({
        endpoint: "/api/git/github/repos",
        status: 401,
        cause: new Error("Sign in with GitHub to list your repositories."),
      });
    });
    fakeGitApi.connectForgeToken.mockImplementation(async () => {
      signedIn = true;
      return signedInGithub({ authSource: "token" });
    });
    const view = await render();
    const token = () =>
      view.container.querySelector<HTMLInputElement>('input[aria-label="GitHub access token"]');
    await waitFor(() => token() !== null, "inline sign-in");

    expect(view.container.textContent).toContain("Connect GitHub");
    expect(view.rows()).toHaveLength(0);

    await typeInto(token(), "ghp_example");
    await click(buttonNamed(view.container, "Connect"));
    await waitFor(() => view.rows().length === 3, "repositories after sign-in");

    expect(token()).toBeNull();
  });

  test("shows the inline sign-in instead of the list when GitHub is not connected", async () => {
    fakeGitApi.listForges.mockImplementation(async () => [githubStatus()]);
    const view = await render();
    await waitFor(
      () => buttonNamed(view.container, "Sign in with GitHub") !== undefined,
      "sign-in button",
    );

    expect(view.search()?.disabled).toBe(true);
    expect(buttonNamed(view.container, "Clone & add")).toBeUndefined();
  });
});
