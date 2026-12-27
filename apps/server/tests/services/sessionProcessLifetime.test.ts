import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { getPriority } from "node:os";
import {
  FINISH,
  isAlive,
  makeProviderProcessHost,
  type ProviderProcessHost,
} from "../support/providerProcessHost.ts";
import { waitUntil } from "../support/wait.ts";

const TEST_TIMEOUT_MS = 60_000;
const END_TIMEOUT_MS = 15_000;

describe("a session's provider processes", () => {
  let host: ProviderProcessHost;
  beforeEach(async () => {
    host = await makeProviderProcessHost();
  }, TEST_TIMEOUT_MS);
  afterEach(() => host.dispose(), TEST_TIMEOUT_MS);

  const waitForEnd = (...pids: ReadonlyArray<number>) =>
    waitUntil(() => !pids.some(isAlive), END_TIMEOUT_MS);

  it(
    "all end when the turn is interrupted, before the next turn starts",
    async () => {
      await host.send("Work");
      const first = await host.start(1);
      await host.interrupt();
      await host.send("Work again");
      const second = await host.start(2);

      expect(second.overlap).toEqual([]);
      expect([first.provider, first.tool].some(isAlive)).toBe(false);
      expect(host.runningProviders()).toEqual([second]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "all end when a message steers the turn, before the steered turn starts",
    async () => {
      await host.send("Work");
      await host.start(1);
      await host.send("Change course", "steer");
      const second = await host.start(2);

      expect(second.overlap).toEqual([]);
      expect(host.runningProviders()).toEqual([second]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "all end when a worker is canceled",
    async () => {
      const delegation = await host.delegate();
      const worker = await host.start(1);
      await host.request(`/api/delegations/${delegation.id}/cancel`, "POST");

      await waitForEnd(worker.provider, worker.tool);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "all end when every worker is stopped",
    async () => {
      await host.delegate();
      const worker = await host.start(1);
      await host.request(`/api/threads/${host.threadId}/workers/stop`, "POST");

      await waitForEnd(worker.provider, worker.tool);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "end with a killed server, so the resumed session has exactly one",
    async () => {
      await host.send("Work");
      const first = await host.start(1);
      await waitUntil(() => host.recordedProcesses() === 1);
      await host.killServer();
      await waitForEnd(first.provider, first.tool);
      await host.startServer();
      const resumed = await host.start(2);

      expect(resumed.overlap).toEqual([]);
      expect(host.runningProviders()).toEqual([resumed]);
      await waitUntil(() => host.recordedProcesses() === 1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "run below the server's priority",
    async () => {
      await host.send("Work");
      const { provider, tool } = await host.start(1);

      expect(getPriority(provider)).toBeGreaterThan(getPriority(host.serverPid()));
      expect(getPriority(tool)).toBeGreaterThan(getPriority(host.serverPid()));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "leave a detached helper running after the turn completes",
    async () => {
      await host.send(FINISH);
      const { provider, tool } = await host.start(1);
      await waitUntil(async () => (await host.lastTurnStatus()) === "completed", END_TIMEOUT_MS);
      await waitForEnd(provider);

      expect(isAlive(tool)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );
});
