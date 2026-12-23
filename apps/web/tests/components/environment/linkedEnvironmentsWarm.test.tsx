import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { type HealthStatus } from "@scuttle/contracts";
import { act, useState } from "react";
import { EnvironmentPicker } from "../../../src/components/environment/EnvironmentPicker.tsx";
import {
  linkedList,
  useLinkedEnvironments,
  warmLinkedEnvironments,
} from "../../../src/components/environment/linkedEnvironments.ts";
import { setLocalHealth, useLocalMachine } from "../../../src/lib/useLocalMachine.ts";
import {
  BUILD_BOX,
  nextTask,
  renderComponent,
  requests,
  setRoutes,
  SIGNED_IN,
  SIGNED_OUT,
  SSH_HOST,
  useCloudSettingsHarness,
  waitForText,
} from "../../support/cloudSettingsHarness.tsx";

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

const cloudCalls = () => requests.filter((entry) => entry.url.startsWith("/api/cloud/"));

const FAKE_TIMER_ID = 9_001;

const trackThirtySecondTimers = () => {
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const state = { started: 0, cleared: 0 };
  const setSpy = spyOn(globalThis, "setInterval").mockImplementation(((
    handler: () => void,
    delay?: number,
  ) => {
    if (delay !== 30_000) return realSetInterval(handler, delay);
    state.started += 1;

    return FAKE_TIMER_ID;
  }) as typeof setInterval);
  const clearSpy = spyOn(globalThis, "clearInterval").mockImplementation(((
    id?: Parameters<typeof clearInterval>[0],
  ) => {
    if (id === FAKE_TIMER_ID) state.cleared += 1;
    else realClearInterval(id);
  }) as typeof clearInterval);

  return {
    state,
    restore: () => {
      setSpy.mockRestore();
      clearSpy.mockRestore();
    },
  };
};

function CachedState() {
  const [state] = useLinkedEnvironments(false);

  return <p>{`cached:${state.kind}`}</p>;
}

afterEach(() => setLocalHealth(null));

describe("warmLinkedEnvironments", () => {
  test("loads the status and the machine list for a signed-in account", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
    });

    const host = await renderComponent(CachedState, "cached:loading");
    await act(async () => warmLinkedEnvironments());
    await waitForText(host, "cached:ready");

    expect(
      cloudCalls()
        .map((entry) => entry.url)
        .toSorted(),
    ).toEqual(["/api/cloud/environments", "/api/cloud/status"]);
  });

  test("reads as signed out without requesting the machine list", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_OUT },
      "/api/cloud/environments": { status: 401, body: { error: "Sign in first." } },
    });

    const host = await renderComponent(CachedState, "cached:loading");
    await act(async () => warmLinkedEnvironments());
    await waitForText(host, "cached:signed-out");
    expect(cloudCalls().map((entry) => entry.url)).toEqual(["/api/cloud/status"]);
  });

  test("adds SSH hosts to linked machines, and offers them when signed out or Connect fails", async () => {
    const sshRoute = { status: 200, body: { environments: [SSH_HOST] } };
    function Names() {
      const [state] = useLinkedEnvironments(false);
      return <p>{`names:${linkedList(state).map((environment) => environment.name)}.`}</p>;
    }
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
      "/api/ssh-environments": sshRoute,
    });
    const host = await renderComponent(Names, "names:.");
    await act(async () => warmLinkedEnvironments());
    await waitForText(host, "names:build-box,devbox.");

    for (const status of [
      { status: 200, body: SIGNED_OUT },
      { status: 502, body: { error: "Scuttle Connect is unavailable." } },
    ]) {
      setRoutes({ "/api/cloud/status": status, "/api/ssh-environments": sshRoute });
      await act(async () => warmLinkedEnvironments());
      await waitForText(host, "names:devbox.");
    }
  });

  test("starts when the environment trigger gets focus, before the menu opens", async () => {
    setLocalHealth(HEALTH);
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
    });
    const host = await renderComponent(
      () => (
        <EnvironmentPicker
          value={null}
          onValueChange={() => undefined}
          linked={{ kind: "loading" }}
          onOpenSettings={() => undefined}
        />
      ),
      "homeserver",
    );
    expect(cloudCalls()).toHaveLength(0);

    await act(async () => host.querySelector("button")?.focus());
    await nextTask();

    expect(cloudCalls().map((entry) => entry.url)).toContain("/api/cloud/environments");
  });
});

describe("shared refresh timers", () => {
  test("runs one 30 second timer for every active linked machine reader and clears it with the last", async () => {
    setRoutes({
      "/api/cloud/status": { status: 200, body: SIGNED_IN },
      "/api/cloud/environments": { status: 200, body: { environments: [BUILD_BOX] } },
    });
    const timers = trackThirtySecondTimers();
    function Reader({ name }: { readonly name: string }) {
      const [state] = useLinkedEnvironments(true);

      return <p>{`${name}:${state.kind}`}</p>;
    }
    function Probe() {
      const [readers, setReaders] = useState(2);

      return (
        <>
          <button type="button" onClick={() => setReaders((count) => count - 1)}>
            drop
          </button>
          {readers >= 1 && <Reader name="a" />}
          {readers >= 2 && <Reader name="b" />}
        </>
      );
    }
    const drop = (host: HTMLElement) => act(async () => host.querySelector("button")?.click());
    try {
      const host = await renderComponent(Probe, "b:ready");
      expect(timers.state).toEqual({ started: 1, cleared: 0 });

      await drop(host);
      expect(timers.state).toEqual({ started: 1, cleared: 0 });

      await drop(host);
      expect(timers.state).toEqual({ started: 1, cleared: 1 });
    } finally {
      timers.restore();
    }
  });

  test("runs one 30 second health timer however many components name the machine", async () => {
    setLocalHealth(HEALTH);
    const timers = trackThirtySecondTimers();
    function Label({ id }: { readonly id: string }) {
      return <p>{`${id}:${useLocalMachine().label}`}</p>;
    }
    try {
      await renderComponent(
        () => (
          <>
            <Label id="a" />
            <Label id="b" />
            <Label id="c" />
          </>
        ),
        "c:",
      );

      expect(timers.state.started).toBe(1);
    } finally {
      timers.restore();
    }
  });
});
