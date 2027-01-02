import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus, LinkedEnvironment } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { EnvironmentPicker } from "../../../src/components/environment/EnvironmentPicker.tsx";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
  useMoveDestinations,
} from "../../../src/components/environment/EnvironmentTargetList.tsx";
import {
  type LinkedEnvironments,
  useLinkedEnvironments,
} from "../../../src/components/environment/linkedEnvironments.ts";
import { LinkedEnvironmentList } from "../../../src/components/settings/LinkedEnvironmentList.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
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

const decodeLinked = Schema.decodeUnknownSync(LinkedEnvironment);
const SELF_BOX = decodeLinked({ ...BUILD_BOX, id: "env_pc", name: "Aidan-PC" });
const BUILD = decodeLinked(BUILD_BOX);
const SELF_BINDING = Schema.decodeUnknownSync(EnvironmentBinding)({
  id: "env_pc",
  name: "Aidan-PC",
});

const HEALTH: HealthStatus = {
  status: "ok",
  service: "scuttle-server",
  version: "1.0.0",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00Z",
  platform: "linux",
  hostname: "homeserver",
  linkedEnvironment: SELF_BINDING,
};

const READY: LinkedEnvironments = { kind: "ready", environments: [SELF_BOX, BUILD] };

describe("EnvironmentPicker", () => {
  test("labels the local option by the server host and hides the server's own linked machine", async () => {
    setLocalHealth(HEALTH);
    const host = await renderComponent(
      () => (
        <EnvironmentPicker
          value={null}
          onValueChange={() => undefined}
          linked={READY}
          onOpenSettings={() => undefined}
        />
      ),
      "Aidan-PC",
    );
    await act(async () => host.querySelector("button")?.click());
    await waitForText(document.body, "Link another machine…");
    const menu = document.body.textContent ?? "";

    expect(menu).toContain("Linux");
    expect(menu).not.toContain("homeserver");
    expect(menu).toContain("build-box");
    expect(menu).not.toContain("This machine");
    expect(document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
  });

  test("lists the local machine and linked machines in one named group", async () => {
    setLocalHealth(HEALTH);
    const host = await renderComponent(
      () => (
        <EnvironmentPicker
          value={null}
          onValueChange={() => undefined}
          linked={READY}
          onOpenSettings={() => undefined}
        />
      ),
      "Aidan-PC",
    );
    await act(async () => host.querySelector("button")?.click());
    await waitForText(document.body, "Link another machine…");

    const groups = document.querySelectorAll('[role="menu"] [role="group"]');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.getAttribute("aria-label")).toBe("Machines");
    expect(groups[0]?.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
    expect(groups[0]?.querySelector('[role="separator"]')).toBeNull();
    expect(document.querySelectorAll('[role="menu"] [role="separator"]')).toHaveLength(1);
  });
});

function Targets({
  currentId,
  environments,
}: {
  readonly currentId: string | null;
  readonly environments: ReadonlyArray<LinkedEnvironment>;
}) {
  return (
    <EnvironmentTargetList
      value={LOCAL_TARGET}
      onValueChange={() => undefined}
      destinations={useMoveDestinations(environments, currentId)}
    />
  );
}

describe("EnvironmentTargetList", () => {
  test("omits both the server and its own linked machine while the thread runs here", async () => {
    setLocalHealth(HEALTH);
    const host = await renderComponent(
      () => <Targets currentId={null} environments={[SELF_BOX, BUILD]} />,
      "build-box",
    );

    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(1);
    expect(host.textContent).not.toContain("Aidan-PC");
    expect(host.textContent).not.toContain("homeserver");
    expect(host.textContent).not.toContain("Current");
  });

  test("lets a thread bound to the server's own linked id move back to the local target", async () => {
    setLocalHealth(HEALTH);
    const host = await renderComponent(
      () => <Targets currentId={SELF_BOX.id} environments={[SELF_BOX, BUILD]} />,
      "Aidan-PC",
    );

    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(host.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toContain(
      "Aidan-PC",
    );
  });
});

describe("LinkedEnvironmentList", () => {
  test("marks the server's own machine with a This machine tag and no Unpair button", async () => {
    setLocalHealth(HEALTH);
    setRoutes({
      "/api/cloud/environments": { status: 200, body: { environments: [SELF_BOX, BUILD] } },
    });
    const host = await renderComponent(
      () => <LinkedEnvironmentList refreshToken={0} signedIn onSignIn={() => undefined} />,
      "build-box",
    );
    const rows = host.textContent ?? "";

    expect(rows).toContain("Aidan-PC");
    expect(rows.match(/Aidan-PC/g)).toHaveLength(1);
    expect(rows).toContain("This machine");
    expect(buttonNamed(host, "Unpair Aidan-PC")).toBeNull();
    expect(buttonNamed(host, "Unpair build-box")).not.toBeNull();
  });
});

describe("in the desktop app on a Mac", () => {
  const OWN_HOST = "aidans-macbook-air";
  const OWN_LINK = decodeLinked({
    ...BUILD_BOX,
    id: "env_air",
    name: OWN_HOST,
    hostname: OWN_HOST,
  });
  const openDesktopApp = () => {
    Reflect.set(window, "scuttleDesktop", {
      info: { serverUrl: "http://127.0.0.1:4100" },
      getDesktopInfo: async () => ({}),
    });
    const { linkedEnvironment: _, ...unlinked } = HEALTH;
    setLocalHealth({ ...unlinked, platform: "darwin", hostname: "Aidans-MacBook-Air.local" });
  };

  afterEach(() => void Reflect.deleteProperty(window, "scuttleDesktop"));

  test("the picker offers This machine and only the other linked machines", async () => {
    openDesktopApp();
    const host = await renderComponent(
      () => (
        <EnvironmentPicker
          value={null}
          onValueChange={() => undefined}
          linked={{ kind: "ready", environments: [OWN_LINK, BUILD] }}
          onOpenSettings={() => undefined}
        />
      ),
      "This machine",
    );
    await act(async () => host.querySelector("button")?.click());
    await waitForText(document.body, "Link another machine…");
    const menu = document.body.textContent?.toLowerCase() ?? "";

    expect(menu).toContain("this machinemacos");
    expect(menu).toContain("build-box");
    expect(menu).not.toContain(OWN_HOST);
    expect(document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
  });

  test("the move targets never name this machine's host", async () => {
    openDesktopApp();
    const host = await renderComponent(
      () => <Targets currentId={null} environments={[OWN_LINK, BUILD]} />,
      "build-box",
    );

    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(1);
    expect(host.textContent?.toLowerCase()).not.toContain(OWN_HOST);
    expect(host.textContent).toContain("build-box");
  });

  test("Settings lists this machine without an Unpair button and Unpairs other machines", async () => {
    openDesktopApp();
    setRoutes({
      "/api/cloud/environments": { status: 200, body: { environments: [OWN_LINK, BUILD] } },
    });
    const host = await renderComponent(
      () => <LinkedEnvironmentList refreshToken={0} signedIn onSignIn={() => undefined} />,
      "build-box",
    );

    expect(buttonNamed(host, `Unpair ${OWN_HOST}`)).toBeNull();
    expect(buttonNamed(host, "Unpair build-box")).not.toBeNull();
    expect(host.textContent).toContain("This machine");
  });
});

describe("useLinkedEnvironments", () => {
  test("reloads on a 30 second interval while active so status flips without reopening", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD] } },
    });
    const ticks: Array<() => void> = [];
    const realSetInterval = globalThis.setInterval;
    const intervals = spyOn(globalThis, "setInterval").mockImplementation(((
      handler: () => void,
      delay?: number,
    ) => {
      if (delay !== 30_000) return realSetInterval(handler, delay);
      ticks.push(handler);

      return 0;
    }) as typeof setInterval);
    const listed = () => requests.filter((r) => r.url === "/api/cloud/environments").length;
    function Probe() {
      const [state] = useLinkedEnvironments(true);
      return <p>{state.kind}</p>;
    }
    try {
      await renderComponent(Probe, "ready");
      const before = listed();
      await act(async () => ticks.forEach((tick) => tick()));
      await nextTask();

      expect(ticks).toHaveLength(1);
      expect(listed()).toBe(before + 1);
    } finally {
      intervals.mockRestore();
    }
  });
});
