import { describe, expect, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { MoveEnvironmentDialog } from "../../../src/components/environment/MoveEnvironmentDialog.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import {
  BUILD_BOX,
  buttonByText,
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
import { makeThread } from "../../support/workspaceFixtures.ts";

useCloudSettingsHarness();

const HEALTH: HealthStatus = {
  status: "ok",
  service: "scuttle-server",
  version: "1.0.0",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00Z",
  platform: "linux",
  hostname: "homeserver",
};

const OFFLINE_BOX = {
  ...BUILD_BOX,
  id: "env_2",
  name: "macbook-pro",
  status: "offline",
  lastSeenAt: null,
};

const HANDOFF_URL = "/api/threads/t1/handoff-environment";

const signedIn = (environments: ReadonlyArray<unknown>) =>
  setRoutes({
    "/api/cloud/status": { status: 200, body: SIGNED_IN },
    "/api/cloud/environments": { status: 200, body: { environments } },
  });

const renderDialog = async (environment?: EnvironmentBinding) => {
  setLocalHealth(HEALTH);
  const thread = makeThread("t1", {
    title: "Scuttlehead",
    cwd: "/repo/app",
    ...(environment === undefined ? {} : { environment }),
  });
  await renderComponent(
    () => (
      <>
        <p>ready</p>
        <MoveEnvironmentDialog
          subject={{ kind: "thread", thread }}
          open
          onOpenChange={() => undefined}
        />
      </>
    ),
    "ready",
  );
  await waitForText(document.body, "Move Scuttlehead");
};

const route = () => document.querySelector('[aria-live="polite"]')?.textContent ?? "";
const radios = () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
const moveButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]');

const pickRadio = async (name: string) => {
  await act(async () =>
    radios()
      .find((radio) => radio.textContent?.includes(name))
      ?.click(),
  );
  await nextTask();
};

describe("MoveEnvironmentDialog", () => {
  test("lists only the other machines and waits for a destination", async () => {
    signedIn([BUILD_BOX, OFFLINE_BOX]);
    await renderDialog();
    await waitForText(document.body, "build-box");

    expect(radios().map((radio) => radio.textContent)).toEqual([
      expect.stringContaining("build-box"),
      expect.stringContaining("macbook-pro"),
    ]);
    expect(document.body.textContent).toContain("Online");
    expect(document.body.textContent).toContain("Offline");
    expect(route()).toContain("homeserver");
    expect(route()).toContain("Choose a destination");
    expect(moveButton()?.disabled).toBe(true);
  });

  test("updates the route when the destination changes", async () => {
    signedIn([BUILD_BOX, OFFLINE_BOX]);
    await renderDialog();
    await waitForText(document.body, "build-box");

    await pickRadio("build-box");
    expect(route()).toContain("build-box");
    expect(route()).not.toContain("Choose a destination");

    await pickRadio("macbook-pro");
    expect(route()).toContain("macbook-pro");
    expect(route()).not.toContain("build-box");
    expect(document.body.textContent).toContain("It waits there until you move it back");
  });

  test("keeps the folder collapsed, then validates and sends a custom folder", async () => {
    signedIn([BUILD_BOX]);
    await renderDialog();
    await waitForText(document.body, "build-box");
    await pickRadio("build-box");
    const change = buttonByText(document.body, "Change");

    expect(change?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[title="/repo/app"]')?.textContent).toBe("/repo/app");
    expect(document.querySelector("input[aria-label]")).toBeNull();

    await act(async () => change?.click());
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="Folder on build-box"]',
    );
    if (input === null) throw new Error("The folder input did not open.");
    await typeInto(input, "repo");

    expect(document.body.textContent).toContain("Enter an absolute path");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(moveButton()?.disabled).toBe(true);

    await typeInto(input, "/srv/app");
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
      [HANDOFF_URL]: { status: 500, body: { message: "Handoff failed" } },
    });
    await act(async () => moveButton()?.click());
    await waitForText(document.body, "Move");
    for (let task = 0; task < 5; task++) await nextTask();

    expect(requests.find((request) => request.url === HANDOFF_URL)?.body).toEqual({
      targetEnvironmentId: "env_1",
      targetCwd: "/srv/app",
    });
    expect(document.querySelector('footer [role="alert"]')).not.toBeNull();
  });

  test("shows Moving and locks the buttons while the handoff runs", async () => {
    signedIn([BUILD_BOX]);
    await renderDialog();
    await waitForText(document.body, "build-box");
    await pickRadio("build-box");
    const stubbed = globalThis.fetch;
    let release: (response: Response) => void = () => undefined;
    globalThis.fetch = Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        String(input) === HANDOFF_URL
          ? new Promise<Response>((resolve) => {
              release = resolve;
            })
          : stubbed(input, init),
      { preconnect: stubbed.preconnect },
    );
    try {
      await act(async () => moveButton()?.click());
      await waitForText(document.body, "Moving…");

      expect(moveButton()?.disabled).toBe(true);
      expect(buttonByText(document.body, "Cancel")?.disabled).toBe(true);
    } finally {
      await act(async () => release(new Response("", { status: 500 })));
      globalThis.fetch = stubbed;
    }
  });

  test("offers This machine as the destination for a thread on a linked machine", async () => {
    signedIn([BUILD_BOX]);
    await renderDialog(
      Schema.decodeUnknownSync(EnvironmentBinding)({ id: "env_1", name: "build-box" }),
    );
    await waitForText(document.body, "Ready");

    expect(radios()).toHaveLength(1);
    expect(radios()[0]?.getAttribute("aria-checked")).toBe("true");
    expect(radios()[0]?.textContent).toContain("homeserver");
    expect(route()).toContain("build-box");
    expect(route()).toContain("homeserver");
    expect(document.body.textContent).toContain("Project folder");
    expect(document.body.textContent).not.toContain("can’t start turns");
  });

  test("points to Settings instead of an empty list when no other machine is linked", async () => {
    signedIn([]);
    await renderDialog();
    await waitForText(document.body, "Link another machine in Settings");

    expect(document.querySelector('[role="radiogroup"]')).toBeNull();
    expect(route()).toContain("Choose a destination");
  });

  test("asks to sign in when signed out of Scuttle Connect", async () => {
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    await renderDialog();
    await waitForText(document.body, "Sign in to Scuttle Connect to link another machine");

    expect(document.querySelector('[role="radiogroup"]')).toBeNull();
  });

  test("reports a failed machine list with a Retry button", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 500, body: { message: "Connect is down" } },
    });
    await renderDialog();
    await waitForText(document.body, "Retry");

    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(buttonByText(document.body, "Retry")).not.toBeUndefined();
  });

  test("says it is checking linked machines while the list loads", async () => {
    const stubbed = globalThis.fetch;
    globalThis.fetch = Object.assign(() => new Promise<Response>(() => undefined), {
      preconnect: stubbed.preconnect,
    });
    try {
      await renderDialog();

      expect(document.body.textContent).toContain("Checking linked machines…");
      expect(document.querySelector('[role="radiogroup"]')).toBeNull();
    } finally {
      globalThis.fetch = stubbed;
    }
  });
});
