import { mock } from "bun:test";
import type { ScuttleGitApi } from "@scuttle/client-runtime";
import type { ForgeStatus, GithubRepo, Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { act, type ReactNode } from "react";
import { TEST_TIME } from "./workspaceFixtures.ts";

const GIT_API = Bun.resolveSync("../../src/components/git/gitApi.ts", import.meta.dir);

type FakeGitApi = Pick<
  ScuttleGitApi,
  | "listForges"
  | "connectForgeToken"
  | "disconnectForge"
  | "startGithubDeviceFlow"
  | "pollGithubDeviceFlow"
  | "listGithubRepos"
  | "cloneGithubRepo"
>;

export const githubStatus = (overrides: Partial<ForgeStatus> = {}): ForgeStatus => ({
  forge: "github",
  connected: false,
  authSource: "none",
  host: "github.com",
  username: null,
  displayName: null,
  avatarUrl: null,
  scopes: [],
  cliInstalled: false,
  cliVersion: null,
  cliAuthenticated: false,
  hasStoredCredential: false,
  oauthAvailable: true,
  ...overrides,
});

export const signedInGithub = (overrides: Partial<ForgeStatus> = {}): ForgeStatus =>
  githubStatus({
    connected: true,
    authSource: "oauth",
    username: "octocat",
    displayName: "The Octocat",
    avatarUrl: "https://avatars.githubusercontent.com/u/583231",
    scopes: ["repo"],
    hasStoredCredential: true,
    ...overrides,
  });

export const githubRepo = (fullName: string, overrides: Partial<GithubRepo> = {}): GithubRepo => {
  const [owner = "octocat", name = fullName] = fullName.split("/");
  return {
    fullName,
    owner,
    name,
    description: null,
    isPrivate: false,
    defaultBranch: "main",
    cloneUrl: `https://github.com/${fullName}.git`,
    sshUrl: `git@github.com:${fullName}.git`,
    htmlUrl: `https://github.com/${fullName}`,
    language: null,
    updatedAt: TEST_TIME,
    pushedAt: TEST_TIME,
    ...overrides,
  };
};

export const clonedProject = (name: string, path: string): Project => ({
  id: ProjectId.make(`proj-${name}`),
  name,
  path,
  defaultBranch: "main",
  isGitRepo: true,
  isScratch: false,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
});

const unused = (name: string) => () => Promise.reject(new Error(`${name} was not expected`));

export const fakeGitApi = {
  listForges: mock<FakeGitApi["listForges"]>(async () => [githubStatus()]),
  connectForgeToken: mock<FakeGitApi["connectForgeToken"]>(unused("connectForgeToken")),
  disconnectForge: mock<FakeGitApi["disconnectForge"]>(unused("disconnectForge")),
  startGithubDeviceFlow: mock<FakeGitApi["startGithubDeviceFlow"]>(unused("startGithubDeviceFlow")),
  pollGithubDeviceFlow: mock<FakeGitApi["pollGithubDeviceFlow"]>(unused("pollGithubDeviceFlow")),
  listGithubRepos: mock<FakeGitApi["listGithubRepos"]>(async () => ({
    authSource: "oauth",
    items: [],
  })),
  cloneGithubRepo: mock<FakeGitApi["cloneGithubRepo"]>(unused("cloneGithubRepo")),
} satisfies FakeGitApi;

export const resetFakeGitApi = () => {
  for (const fn of Object.values(fakeGitApi)) fn.mockClear();
  fakeGitApi.listForges.mockImplementation(async () => [githubStatus()]);
  fakeGitApi.connectForgeToken.mockImplementation(unused("connectForgeToken"));
  fakeGitApi.disconnectForge.mockImplementation(unused("disconnectForge"));
  fakeGitApi.startGithubDeviceFlow.mockImplementation(unused("startGithubDeviceFlow"));
  fakeGitApi.pollGithubDeviceFlow.mockImplementation(unused("pollGithubDeviceFlow"));
  fakeGitApi.listGithubRepos.mockImplementation(async () => ({ authSource: "oauth", items: [] }));
  fakeGitApi.cloneGithubRepo.mockImplementation(unused("cloneGithubRepo"));
};

export const installGitApiMock = async (): Promise<() => Promise<void>> => {
  const original = { ...(await import(GIT_API)) };
  await mock.module(GIT_API, () => ({ ...original, getGitApi: async () => fakeGitApi }));
  return async () => {
    await mock.module(GIT_API, () => original);
  };
};

export const mount = async (element: ReactNode) => {
  const client = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = client.createRoot(container);
  await act(async () => root.render(element));
  await settle();

  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
};

export const settle = (ms = 0) => act(async () => Bun.sleep(ms));

export const waitFor = async (check: () => boolean, label: string) => {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline && !check()) await settle(5);
  if (!check()) throw new Error(`Timed out waiting for ${label}`);
};

export const buttonNamed = (host: ParentNode, text: string) =>
  [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === text);

export const click = (element: Element | undefined) =>
  act(async () => {
    if (element === undefined) throw new Error("Nothing to click");
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

export const typeInto = (input: HTMLInputElement | null, text: string) =>
  act(async () => {
    if (input === null) throw new Error("No input to type into");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

export const pressKey = (target: Element | null, key: string) =>
  act(async () => {
    if (target === null) throw new Error(`No element to press ${key} on`);
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
