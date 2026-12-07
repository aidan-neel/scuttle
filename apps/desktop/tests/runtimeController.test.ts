import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  createDesktopRuntimeController,
  restartDelayMs,
  type RuntimeEvent,
} from "../src/bun/runtimeController.ts";
import type { RunningDesktopServer } from "../src/bun/serverProcess.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const userDataDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-rt-watchdog-"));
  tempDirs.push(dir);
  return dir;
};

const fakeServers = () => {
  const stopped: string[] = [];
  let starts = 0;
  const start = async (): Promise<RunningDesktopServer> => {
    starts += 1;
    const url = `http://127.0.0.1:${5000 + starts}`;
    return {
      url,
      host: "127.0.0.1",
      port: 5000 + starts,
      stop: async () => {
        stopped.push(url);
      },
    };
  };

  return { start, stopped, starts: () => starts };
};

const waitFor = async (condition: () => boolean, timeoutMs = 3_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await Bun.sleep(10);
  return condition();
};

describe("runtime watchdog", () => {
  it("restarts a backend that stops answering health checks and keeps the new one", async () => {
    const servers = fakeServers();
    const unhealthy = new Set(["http://127.0.0.1:5001"]);
    const events: RuntimeEvent[] = [];
    const navigated: string[] = [];
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: servers.start,
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async (url) => !unhealthy.has(url),
      watchdog: { intervalMs: 10, retryMs: 10, failuresBeforeRestart: 3 },
      onEvent: (event) => events.push(event),
      onNavigate: (url) => navigated.push(url),
    });

    await controller.startInitial();

    expect(await waitFor(() => controller.getServerUrl() === "http://127.0.0.1:5002")).toBe(true);
    expect(servers.stopped).toEqual(["http://127.0.0.1:5001"]);
    expect(navigated).toEqual(["http://127.0.0.1:5002"]);
    expect(controller.getState().error).toBeNull();
    expect(events.map((event) => event.kind)).toEqual(["backend-unhealthy", "backend-restarted"]);

    await Bun.sleep(100);
    expect(servers.starts()).toBe(2);
    await controller.stop();
  });

  it("keeps retrying a failed restart with backoff and reports each failure", async () => {
    const servers = fakeServers();
    let failuresLeft = 2;
    let crash: ((detail: string) => void) | null = null;
    const errors: Array<string | null> = [];
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: async () => {
        if (servers.starts() > 0 && failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("port in use");
        }
        const server = await servers.start();
        return {
          ...server,
          onUnexpectedExit: (listener) => {
            crash = listener;
            return () => {};
          },
        };
      },
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: () => {},
    });
    controller.subscribe((state) => errors.push(state.error));

    await controller.startInitial();
    const crashedAt = Date.now();
    crash!("backend exited (1)");

    expect(await waitFor(() => servers.starts() === 2, 5_000)).toBe(true);
    expect(Date.now() - crashedAt).toBeGreaterThanOrEqual(restartDelayMs(0) + restartDelayMs(1));
    expect(errors).toEqual([
      null,
      "backend exited (1) Restarting the backend…",
      "port in use Retrying…",
      "port in use Retrying…",
      null,
    ]);
    await controller.stop();
  });

  it("stops a backend that finishes restarting after the app quit", async () => {
    let releaseStart = () => {};
    let crash: ((detail: string) => void) | null = null;
    const stopped: string[] = [];
    let starts = 0;
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: async () => {
        starts += 1;
        const url = `http://127.0.0.1:${6000 + starts}`;
        if (starts > 1) await new Promise<void>((resolve) => (releaseStart = resolve));
        return {
          url,
          host: "127.0.0.1",
          port: 6000 + starts,
          stop: async () => {
            stopped.push(url);
          },
          onUnexpectedExit: (listener) => {
            crash = listener;
            return () => {};
          },
        };
      },
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: () => {},
    });

    await controller.startInitial();
    crash!("backend exited (1)");
    expect(await waitFor(() => starts === 2)).toBe(true);
    await controller.stop();
    releaseStart();

    expect(await waitFor(() => stopped.includes("http://127.0.0.1:6002"))).toBe(true);
    expect(controller.getServerUrl()).toBe("");
  });

  it("caps the restart backoff", () => {
    expect([0, 1, 2, 3].map(restartDelayMs)).toEqual([250, 500, 1_000, 2_000]);
    expect(restartDelayMs(30)).toBe(15_000);
  });
});
