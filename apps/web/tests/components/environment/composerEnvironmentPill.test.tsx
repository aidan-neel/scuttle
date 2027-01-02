import { describe, expect, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { FleetProvider } from "../../../src/lib/fleet.tsx";
import { createWorkspaceController } from "../../../src/lib/workspaceController.ts";
import { TargetContext } from "../../../src/lib/workspaceScope.ts";
import { act, type ReactNode } from "react";
import {
  NewThreadEnvironmentPill,
  ThreadEnvironmentPill,
} from "../../../src/components/home/ComposerEnvironmentPill.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import {
  BUILD_BOX,
  nextTask,
  renderComponent as render,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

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

const BUILD = Schema.decodeUnknownSync(EnvironmentBinding)({ id: "env_1", name: "build-box" });

const renderComponent = (view: () => ReactNode, text: string) => {
  const local = createWorkspaceController({ kind: "local" });
  return render(() => <FleetProvider local={local}>{view()}</FleetProvider>, text);
};

const resolvedTo = (id: string, path: string) => ({
  kind: "resolved",
  matchedBy: "git-remote",
  project: { id, name: "App", path, cloudProjectId: "git1", isScratch: false },
  alternatives: [],
});

const signedIn = () =>
  setRoutes({
    "/api/projects/resolve": { status: 200, body: resolvedTo("p1", "/repo/app") },
    "/api/environments/env_1/proxy/api/projects/resolve": {
      status: 200,
      body: resolvedTo("p2", "/srv/app"),
    },
    "/api/cloud/status": { status: 200, body: SIGNED_IN },
    "/api/environments": {
      status: 200,
      body: {
        selfEnvironmentId: "self",
        environments: [
          {
            environment: { ...BUILD_BOX, relayConnected: true },
            isSelf: false,
            connection: { kind: "idle" },
          },
        ],
      },
    },
    "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
  });

const RUNNING = { kind: "running", startedAt: "2026-12-07T00:00:00Z", phase: "working" } as const;
const WAITING = { to: BUILD, queuedAt: "2026-12-07T00:00:00Z" };

const moveRequests = () =>
  requests
    .filter(({ method, url }) => method === "POST" && url.endsWith("/environment-move"))
    .map((r) => r.body);

const pill = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Environment: "]');

const openPill = async () => {
  await act(async () => pill()?.click());
  await waitForText(document.body, "Link another machine…");
};

const pickMenuRadio = async (name: string) => {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
    (option) => option.textContent?.includes(name),
  );
  await act(async () => item?.click());
  await nextTask();
};

describe("NewThreadEnvironmentPill", () => {
  test("stays out of the tray while signed out of Scuttle Connect", async () => {
    setLocalHealth(HEALTH);
    setRoutes({ "/api/cloud/status": { status: 200, body: SIGNED_OUT } });
    await renderComponent(
      () => (
        <>
          <p>tray</p>
          <NewThreadEnvironmentPill value={null} onValueChange={() => undefined} />
        </>
      ),
      "tray",
    );
    for (let task = 0; task < 5; task++) await nextTask();

    expect(pill()).toBeNull();
  });

  test("offers linked machines and binds the new thread to the one picked", async () => {
    setLocalHealth(HEALTH);
    signedIn();
    const picked: Array<EnvironmentBinding | null> = [];
    await renderComponent(
      () => <NewThreadEnvironmentPill value={null} onValueChange={(next) => picked.push(next)} />,
      "homeserver",
    );
    await openPill();

    expect(document.body.textContent).toContain("build-box");
    expect(document.body.textContent).toContain("Link another machine…");

    await pickMenuRadio("build-box");

    expect(picked).toEqual([BUILD]);
  });
});

describe("ThreadEnvironmentPill", () => {
  test("names the active remote workspace even for an unbound thread", async () => {
    setLocalHealth(HEALTH);
    signedIn();
    const thread = makeThread("t1");
    await renderComponent(
      () => (
        <TargetContext value={{ kind: "remote", environmentId: BUILD.id }}>
          <ThreadEnvironmentPill subject={{ kind: "thread", thread }} />
        </TargetContext>
      ),
      "build-box",
    );

    expect(pill()?.getAttribute("aria-label")).toBe("Environment: build-box");
  });

  test("picking another machine opens the move with that machine chosen", async () => {
    setLocalHealth(HEALTH);
    signedIn();
    const thread = makeThread("t1", { cwd: "/repo/app" });
    await renderComponent(
      () => <ThreadEnvironmentPill subject={{ kind: "thread", thread }} />,
      "homeserver",
    );
    await openPill();
    await pickMenuRadio("build-box");
    await waitForText(document.body, "Move Thread t1");

    const checked = document.querySelector('[role="radio"][aria-checked="true"]');
    expect(checked?.textContent).toContain("build-box");
    await waitForText(document.body, "Move to build-box");
  });

  test("a running bot queues the chosen machine only after confirmation", async () => {
    setLocalHealth(HEALTH);
    signedIn();
    const thread = makeThread("t1", { status: RUNNING });
    const agent = makeAgent("a1", "t1");
    await renderComponent(
      () => <ThreadEnvironmentPill subject={{ kind: "bot", agent, thread }} />,
      "homeserver",
    );

    expect(pill()?.disabled).toBe(false);
    await openPill();
    await pickMenuRadio("build-box");

    await waitForText(document.body, "Move after this turn");
    expect(moveRequests()).toEqual([]);
    await waitForText(document.body, "App");
    await act(async () =>
      document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(),
    );
    expect(moveRequests()).toEqual([{ targetEnvironmentId: "env_1", targetProjectId: "p2" }]);
    expect(document.body.textContent).not.toContain("Move Thread t1");
  });

  test("shows the queued machine with a hint that it waits for the turn", async () => {
    setLocalHealth(HEALTH);
    signedIn();
    const thread = makeThread("t1", { status: RUNNING, pendingEnvironmentMove: WAITING });
    await renderComponent(
      () => <ThreadEnvironmentPill subject={{ kind: "thread", thread }} />,
      "after this turn",
    );

    expect(pill()?.getAttribute("aria-label")).toBe("Environment: build-box, after this turn");
    await openPill();
    expect(document.body.textContent).toContain("Moves to build-box when this turn ends.");
  });

  test("picking the current machine while a move waits cancels it", async () => {
    setLocalHealth(HEALTH);
    signedIn();
    const thread = makeThread("t1", { status: RUNNING, pendingEnvironmentMove: WAITING });
    await renderComponent(
      () => <ThreadEnvironmentPill subject={{ kind: "thread", thread }} />,
      "after this turn",
    );
    await openPill();
    await pickMenuRadio("homeserver");

    expect(moveRequests()).toEqual([{ targetEnvironmentId: null }]);
  });
});
