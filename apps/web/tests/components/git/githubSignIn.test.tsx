import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ForgeStatus } from "@scuttle/contracts";
import {
  buttonNamed,
  click,
  fakeGitApi,
  installGitApiMock,
  mount,
  resetFakeGitApi,
  signedInGithub,
  typeInto,
  waitFor,
} from "../../support/gitApiHarness.tsx";

type SignInModule = typeof import("../../../src/components/git/GithubSignIn.tsx");

let signIn: SignInModule;
let restoreGitApi: () => Promise<void>;
let cleanup: (() => Promise<void>) | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  restoreGitApi = await installGitApiMock();
  signIn = await import("../../../src/components/git/GithubSignIn.tsx");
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

const render = async (oauthAvailable: boolean) => {
  const onSignedIn = mock((_status: ForgeStatus) => {});
  const view = await mount(
    <signIn.GithubSignIn oauthAvailable={oauthAvailable} onSignedIn={onSignedIn} />,
  );
  cleanup = view.unmount;
  return { ...view, onSignedIn };
};

const tokenInput = (host: ParentNode) =>
  host.querySelector<HTMLInputElement>('input[aria-label="GitHub access token"]');

describe("GithubSignIn", () => {
  test("offers Sign in with GitHub and hides the token form behind an expander when OAuth is available", async () => {
    const { container } = await render(true);

    expect(buttonNamed(container, "Sign in with GitHub")).toBeDefined();
    expect(tokenInput(container)).toBeNull();

    const expander = buttonNamed(container, "Or use a personal access token");
    expect(expander?.getAttribute("aria-expanded")).toBe("false");
    await click(expander);

    expect(expander?.getAttribute("aria-expanded")).toBe("true");
    expect(tokenInput(container)).not.toBeNull();
  });

  test("shows the token form directly with a gh hint when OAuth is unavailable", async () => {
    const { container } = await render(false);

    expect(buttonNamed(container, "Sign in with GitHub")).toBeUndefined();
    expect(tokenInput(container)).not.toBeNull();
    expect(container.textContent).toContain("gh auth login");
  });

  test("shows the device code while polling is pending and reports the status once approved", async () => {
    const approved = signedInGithub();
    fakeGitApi.startGithubDeviceFlow.mockImplementation(async () => ({
      flowId: "flow-1",
      userCode: "WDJB-MJHT",
      verificationUri: "https://github.com/login/device",
      expiresAt: "2026-12-08T01:00:00.000Z",
      intervalSeconds: 0.01,
    }));
    let polls = 0;
    let release = false;
    fakeGitApi.pollGithubDeviceFlow.mockImplementation(async () => {
      polls += 1;
      return release
        ? { kind: "complete", status: approved }
        : { kind: "pending", intervalSeconds: 0.01 };
    });
    const { container, onSignedIn } = await render(true);

    await click(buttonNamed(container, "Sign in with GitHub"));
    await waitFor(() => polls >= 2, "a pending poll");

    expect(container.textContent).toContain("WDJB-MJHT");
    expect(buttonNamed(container, "Copy")).toBeDefined();
    expect(buttonNamed(container, "Open GitHub")).toBeDefined();
    expect(container.querySelector('[aria-label="Waiting for authorization"]')).not.toBeNull();
    expect(onSignedIn).not.toHaveBeenCalled();

    release = true;
    await waitFor(() => onSignedIn.mock.calls.length > 0, "sign-in completion");

    expect(onSignedIn).toHaveBeenCalledWith(approved);
    expect(fakeGitApi.pollGithubDeviceFlow).toHaveBeenCalledWith("flow-1");
    expect(container.textContent).not.toContain("WDJB-MJHT");
  });

  test("stops polling when the user cancels the device flow", async () => {
    fakeGitApi.startGithubDeviceFlow.mockImplementation(async () => ({
      flowId: "flow-2",
      userCode: "ABCD-EFGH",
      verificationUri: "https://github.com/login/device",
      expiresAt: "2026-12-08T01:00:00.000Z",
      intervalSeconds: 0.05,
    }));
    const { container } = await render(true);

    await click(buttonNamed(container, "Sign in with GitHub"));
    await click(buttonNamed(container, "Cancel"));
    await waitFor(() => buttonNamed(container, "Sign in with GitHub") !== undefined, "reset");

    expect(fakeGitApi.pollGithubDeviceFlow).not.toHaveBeenCalled();
  });

  test("connects a pasted personal access token through the server", async () => {
    const connected = signedInGithub({ authSource: "token" });
    fakeGitApi.connectForgeToken.mockImplementation(async () => connected);
    const { container, onSignedIn } = await render(false);

    await typeInto(tokenInput(container), "  ghp_example  ");
    await click(buttonNamed(container, "Connect"));
    await waitFor(() => onSignedIn.mock.calls.length > 0, "token sign-in");

    expect(fakeGitApi.connectForgeToken).toHaveBeenCalledWith({
      forge: "github",
      token: "ghp_example",
    });
    expect(onSignedIn).toHaveBeenCalledWith(connected);
  });
});
