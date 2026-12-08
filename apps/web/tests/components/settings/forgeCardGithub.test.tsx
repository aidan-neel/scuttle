import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ForgeStatus } from "@scuttle/contracts";
import {
  buttonNamed,
  click,
  fakeGitApi,
  githubStatus,
  installGitApiMock,
  mount,
  resetFakeGitApi,
  signedInGithub,
  waitFor,
} from "../../support/gitApiHarness.tsx";

type CardModule = typeof import("../../../src/components/git/ForgeCard.tsx");

let card: CardModule;
let restoreGitApi: () => Promise<void>;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  restoreGitApi = await installGitApiMock();
  card = await import("../../../src/components/git/ForgeCard.tsx");
});

afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  resetFakeGitApi();
});

afterAll(async () => {
  await restoreGitApi();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const render = async (status: ForgeStatus) => {
  const onStatus = mock((_status: ForgeStatus) => {});
  const view = await mount(<card.ForgeCard status={status} onStatus={onStatus} />);
  cleanup = view.unmount;
  return { ...view, onStatus };
};

describe("ForgeCard for GitHub", () => {
  test("shows the avatar, login, display name, and OAuth source when signed in", async () => {
    const { container } = await render(signedInGithub());

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://avatars.githubusercontent.com/u/583231",
    );
    expect(container.textContent).toContain("The Octocat");
    expect(container.textContent).toContain("@octocat");
    expect(container.textContent).toContain("Signed in with GitHub");
    expect(buttonNamed(container, "Sign in with GitHub")).toBeUndefined();
  });

  test("signs out a stored credential and hands back the new status", async () => {
    const signedOut = githubStatus();
    fakeGitApi.disconnectForge.mockImplementation(async () => signedOut);
    const { container, onStatus } = await render(signedInGithub());

    await click(buttonNamed(container, "Sign out"));
    await waitFor(() => onStatus.mock.calls.length > 0, "sign out");

    expect(fakeGitApi.disconnectForge).toHaveBeenCalledWith("github");
    expect(onStatus).toHaveBeenCalledWith(signedOut);
  });

  test("labels a token sign-in and falls back to an identicon without an avatar", async () => {
    const { container } = await render(
      signedInGithub({ authSource: "token", avatarUrl: null, displayName: null }),
    );

    expect(container.textContent).toContain("Personal access token");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("@octocat");
  });

  test("labels a gh CLI login without offering Sign out", async () => {
    const { container } = await render(
      signedInGithub({
        authSource: "gh-cli",
        hasStoredCredential: false,
        cliInstalled: true,
        cliAuthenticated: true,
      }),
    );

    expect(container.textContent).toContain("GitHub CLI");
    expect(buttonNamed(container, "Sign out")).toBeUndefined();
  });

  test("offers Sign in with GitHub and a token expander when signed out", async () => {
    const { container } = await render(githubStatus());

    expect(container.textContent).toContain("Not connected");
    expect(buttonNamed(container, "Sign in with GitHub")).toBeDefined();
    expect(buttonNamed(container, "Or use a personal access token")).toBeDefined();
    expect(container.querySelector('input[aria-label="GitHub access token"]')).toBeNull();
  });

  test("shows the token form directly when OAuth is unavailable", async () => {
    const { container } = await render(githubStatus({ oauthAvailable: false }));

    expect(buttonNamed(container, "Sign in with GitHub")).toBeUndefined();
    expect(container.querySelector('input[aria-label="GitHub access token"]')).not.toBeNull();
    expect(container.textContent).toContain("gh auth login");
  });
});

describe("ForgeCard for GitLab", () => {
  test("keeps the host and token form when GitLab is not connected", async () => {
    const { container } = await render(
      githubStatus({ forge: "gitlab", host: "gitlab.com", oauthAvailable: false }),
    );

    expect(container.querySelector('input[aria-label="GitLab host"]')).not.toBeNull();
    expect(container.querySelector('input[aria-label="GitLab access token"]')).not.toBeNull();
    expect(buttonNamed(container, "Sign in with GitHub")).toBeUndefined();
  });
});
