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
  const hungStops: string[] = [];
  let starts = 0;
  const start = async (): Promise<RunningDesktopServer> => {
    starts += 1;
    const url = `http://127.0.0.1:${5000 + starts}`;
    return {
      url,
      host: "127.0.0.1",
      port: 5000 + starts,
      stop: async (options) => {
        stopped.push(url);
        if (options?.hung === true) hungStops.push(url);
      },
    };
  };

  return { start, stopped, hungStops, starts: () => starts };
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
    expect(servers.hungStops).toEqual(["http://127.0.0.1:5001"]);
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
    const stopping = controller.stop();
    releaseStart();
    await stopping;

    expect(stopped).toContain("http://127.0.0.1:6002");
    expect(controller.getServerUrl()).toBe("");
  });

  it("stops a restarted backend that finishes after the user switched runtimes", async () => {
    let releaseRestart = () => {};
    let crash: ((detail: string) => void) | null = null;
    const stopped: string[] = [];
    const navigated: string[] = [];
    let localStarts = 0;
    const server = (url: string): RunningDesktopServer => ({
      url,
      host: "127.0.0.1",
      port: 0,
      stop: async () => {
        stopped.push(url);
      },
    });
    const controller = createDesktopRuntimeController({
      platform: "win32",
      userDataDir: userDataDir(),
      listDistros: async () => [{ name: "Ubuntu", isDefault: true, state: "Running", version: 2 }],
      startLocalServer: async () => {
        localStarts += 1;
        const url = `http://127.0.0.1:${7000 + localStarts}`;
        if (localStarts > 1) await new Promise<void>((resolve) => (releaseRestart = resolve));
        return {
          ...server(url),
          onUnexpectedExit: (listener) => {
            crash = listener;
            return () => {};
          },
        };
      },
      startWslServer: async () => server("http://127.0.0.1:7100"),
      healthCheck: async () => true,
      onNavigate: (url) => navigated.push(url),
    });

    await controller.startInitial();
    crash!("backend exited (1)");
    expect(await waitFor(() => localStarts === 2)).toBe(true);
    await controller.setPreference({ mode: "wsl", wslDistro: "Ubuntu" });
    releaseRestart();

    expect(await waitFor(() => stopped.includes("http://127.0.0.1:7002"))).toBe(true);
    expect(controller.getServerUrl()).toBe("http://127.0.0.1:7100");
    expect(controller.getState()).toMatchObject({ activeMode: "wsl", switching: false });
    expect(navigated).toEqual(["http://127.0.0.1:7100"]);
    await controller.stop();
  });

  it("recovers a backend that crashes after a switch while an older recovery is backing off", async () => {
    const crashes = new Map<string, (detail: string) => void>();
    const events: RuntimeEvent[] = [];
    let localStarts = 0;
    let wslStarts = 0;
    const server = (url: string): RunningDesktopServer => ({
      url,
      host: "127.0.0.1",
      port: 0,
      stop: async () => {},
      onUnexpectedExit: (listener) => {
        crashes.set(url, listener);
        return () => {};
      },
    });
    const controller = createDesktopRuntimeController({
      platform: "win32",
      userDataDir: userDataDir(),
      listDistros: async () => [{ name: "Ubuntu", isDefault: true, state: "Running", version: 2 }],
      startLocalServer: async () => {
        localStarts += 1;
        if (localStarts > 1) throw new Error("port in use");
        return server("http://127.0.0.1:9001");
      },
      startWslServer: async () => {
        wslStarts += 1;
        return server(`http://127.0.0.1:${9100 + wslStarts}`);
      },
      healthCheck: async () => true,
      onEvent: (event) => events.push(event),
      onNavigate: () => {},
    });

    await controller.startInitial();
    crashes.get("http://127.0.0.1:9001")!("local backend exited (1)");
    expect(await waitFor(() => localStarts >= 2)).toBe(true);
    await controller.setPreference({ mode: "wsl", wslDistro: "Ubuntu" });
    crashes.get("http://127.0.0.1:9101")!("wsl backend exited (1)");

    expect(await waitFor(() => controller.getServerUrl() === "http://127.0.0.1:9102")).toBe(true);
    expect(events.filter((event) => event.kind === "backend-unhealthy")).toHaveLength(2);
    await controller.stop();
  });

  it("keeps retrying when no backend could be started and clears a failed switch", async () => {
    const servers = fakeServers();
    let failuresLeft = 3;
    const navigated: string[] = [];
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: async () => {
        if (failuresLeft > 0) {
          failuresLeft -= 1;
          throw new Error("port in use");
        }
        return servers.start();
      },
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: (url) => navigated.push(url),
    });

    expect(controller.startInitial()).rejects.toThrow("port in use");
    expect(controller.getState().error).toBe("port in use");
    expect(controller.setPreference({ mode: "local" })).rejects.toThrow("port in use");
    expect(controller.getState().switching).toBe(false);

    expect(await waitFor(() => controller.getServerUrl() === "http://127.0.0.1:5001")).toBe(true);
    expect(navigated).toEqual(["http://127.0.0.1:5001"]);
    expect(controller.getState()).toMatchObject({ error: null, switching: false });
    await Bun.sleep(50);
    expect(servers.starts()).toBe(1);
    await controller.stop();
  });

  it("waits for a launch in flight and stops the backend it produced", async () => {
    let releaseStart = () => {};
    const stopped: string[] = [];
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: async () => {
        await new Promise<void>((resolve) => (releaseStart = resolve));
        return {
          url: "http://127.0.0.1:8001",
          host: "127.0.0.1",
          port: 8001,
          stop: async () => {
            stopped.push("http://127.0.0.1:8001");
          },
        };
      },
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: () => {},
    });

    const starting = controller.startInitial();
    await Bun.sleep(10);
    let stopDone = false;
    const stopping = controller.stop().then(() => (stopDone = true));
    await Bun.sleep(20);
    expect(stopDone).toBe(false);

    releaseStart();
    await stopping;
    await starting;

    expect(stopped).toEqual(["http://127.0.0.1:8001"]);
    expect(controller.getServerUrl()).toBe("");
  });

  it("gives a backend time to wake after the machine resumes from sleep", async () => {
    const servers = fakeServers();
    let clock = 1_000_000;
    let probes = 0;
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: servers.start,
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => {
        probes += 1;
        if (probes === 1) clock += 60_000;
        return false;
      },
      watchdog: { intervalMs: 5, retryMs: 5, failuresBeforeRestart: 2 },
      now: () => clock,
      onNavigate: () => {},
    });

    await controller.startInitial();
    expect(await waitFor(() => probes >= 8)).toBe(true);
    expect(servers.starts()).toBe(1);

    const ticker = setInterval(() => (clock += 1_000), 2);
    expect(await waitFor(() => servers.starts() === 2)).toBe(true);
    clearInterval(ticker);
    await controller.stop();
  });

  it("suspends the backend for an update and brings it back when asked", async () => {
    const servers = fakeServers();
    let crash: ((detail: string) => void) | null = null;
    const navigated: string[] = [];
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: userDataDir(),
      startLocalServer: async () => ({
        ...(await servers.start()),
        onUnexpectedExit: (listener) => {
          crash = listener;
          return () => {};
        },
      }),
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: (url) => navigated.push(url),
    });

    await controller.startInitial();
    const firstCrash = crash!;
    await controller.suspend();
    firstCrash("backend exited (1)");
    await Bun.sleep(50);

    expect(servers.stopped).toEqual(["http://127.0.0.1:5001"]);
    expect(controller.getServerUrl()).toBe("");
    expect(servers.starts()).toBe(1);

    await controller.resume();

    expect(controller.getServerUrl()).toBe("http://127.0.0.1:5002");
    expect(navigated).toEqual(["http://127.0.0.1:5002"]);
    await controller.stop();
  });

  it("caps the restart backoff", () => {
    expect([0, 1, 2, 3].map(restartDelayMs)).toEqual([250, 500, 1_000, 2_000]);
    expect(restartDelayMs(30)).toBe(15_000);
  });

  it("starts a local Windows backend while the WSL distro list is still loading", async () => {
    let releaseDistros = () => {};
    const events: string[] = [];
    const servers = fakeServers();
    const controller = createDesktopRuntimeController({
      platform: "win32",
      userDataDir: userDataDir(),
      listDistros: async () => {
        events.push("list-start");
        await new Promise<void>((resolve) => (releaseDistros = resolve));
        events.push("list-done");
        return [{ name: "Ubuntu", isDefault: true, state: "Running", version: 2 }];
      },
      startLocalServer: async () => {
        events.push("local-start");
        return servers.start();
      },
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: () => {},
    });

    const starting = controller.startInitial();
    await Bun.sleep(10);
    expect(events).toEqual(["list-start", "local-start"]);
    expect(controller.getServerUrl()).toBe("");

    releaseDistros();
    await starting;

    expect(controller.getServerUrl()).toBe("http://127.0.0.1:5001");
    expect(controller.getState()).toMatchObject({
      activeMode: "local",
      wslAvailable: true,
      preferredWslDistro: "Ubuntu",
    });
    await controller.stop();
  });

  it("stops an early local backend when the app quits before the WSL distro list loads", async () => {
    let releaseDistros = () => {};
    const servers = fakeServers();
    const controller = createDesktopRuntimeController({
      platform: "win32",
      userDataDir: userDataDir(),
      listDistros: async () => {
        await new Promise<void>((resolve) => (releaseDistros = resolve));
        return [];
      },
      startLocalServer: servers.start,
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: () => {},
    });

    const starting = controller.startInitial();
    await Bun.sleep(10);
    let stopDone = false;
    const stopping = controller.stop().then(() => (stopDone = true));
    await Bun.sleep(20);
    expect(stopDone).toBe(false);

    releaseDistros();
    await stopping;
    await starting;

    expect(servers.stopped).toEqual(["http://127.0.0.1:5001"]);
    expect(controller.getServerUrl()).toBe("");
  });

  it("stops an early local backend when listing WSL distros fails", async () => {
    const servers = fakeServers();
    const controller = createDesktopRuntimeController({
      platform: "win32",
      userDataDir: userDataDir(),
      listDistros: async () => {
        await Bun.sleep(10);
        throw new Error("wsl.exe failed");
      },
      startLocalServer: servers.start,
      startWslServer: () => Promise.reject(new Error("unused")),
      healthCheck: async () => true,
      onNavigate: () => {},
    });

    await expect(controller.startInitial()).rejects.toThrow("wsl.exe failed");

    expect(servers.stopped).toEqual(["http://127.0.0.1:5001"]);
    expect(controller.getServerUrl()).toBe("");
    await controller.stop();
  });
});
