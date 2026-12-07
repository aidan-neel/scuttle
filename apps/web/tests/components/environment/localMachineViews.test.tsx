import { describe, expect, spyOn, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus, LinkedEnvironment } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { act } from "react";
import { EnvironmentPicker } from "../../../src/components/environment/EnvironmentPicker.tsx";
import {
  EnvironmentTargetList,
  LOCAL_TARGET,
} from "../../../src/components/environment/EnvironmentTargetList.tsx";
import {
  type LinkedEnvironments,
  useLinkedEnvironments,
} from "../../../src/components/environment/linkedEnvironments.ts";
import { LinkedEnvironmentList } from "../../../src/components/settings/LinkedEnvironmentList.tsx";
import { setLocalHealth } from "../../../src/lib/useLocalMachine.ts";
import {
  BUILD_BOX,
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
    await waitForText(document.body, "Linked machines");
    const menu = document.body.textContent ?? "";

    expect(menu).toContain("homeserver · Linux");
    expect(menu).toContain("build-box");
    expect(menu).not.toContain("This machine");
    expect(document.querySelectorAll('[role="menuitemradio"]')).toHaveLength(2);
  });
});

describe("EnvironmentTargetList", () => {
  test("shows the server as the local target and omits its own linked machine", async () => {
    setLocalHealth(HEALTH);
    const host = await renderComponent(
      () => (
        <EnvironmentTargetList
          value={LOCAL_TARGET}
          onValueChange={() => undefined}
          currentId={null}
          environments={[SELF_BOX, BUILD]}
        />
      ),
      "homeserver",
    );

    expect(host.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(host.textContent).not.toContain("Linux · arm64");
    expect(host.textContent).toContain("homeserver · Linux");
    expect(host.textContent).toContain("Current");
  });

  test("lets a thread bound to the server's own linked id move back to the local target", async () => {
    setLocalHealth(HEALTH);
    const host = await renderComponent(
      () => (
        <EnvironmentTargetList
          value={LOCAL_TARGET}
          onValueChange={() => undefined}
          currentId={SELF_BOX.id}
          environments={[SELF_BOX, BUILD]}
        />
      ),
      "homeserver",
    );

    expect(host.textContent).not.toContain("Current");
  });
});

describe("LinkedEnvironmentList", () => {
  test("marks the server's own machine with a This server pill", async () => {
    setLocalHealth(HEALTH);
    setRoutes({
      "/api/cloud/environments": { status: 200, body: { environments: [SELF_BOX, BUILD] } },
    });
    const host = await renderComponent(
      () => <LinkedEnvironmentList refreshToken={0} />,
      "build-box",
    );
    const rows = host.textContent ?? "";

    expect(rows).toContain("Aidan-PC");
    expect(rows.match(/This server/g)).toHaveLength(1);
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
