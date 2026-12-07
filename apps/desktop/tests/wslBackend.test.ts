import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { DesktopBridge, DesktopRuntimeState } from "@scuttle/contracts";
import { defaultServerConfig } from "../../server/src/config.ts";
import { buildDesktopBridgePreload } from "../src/bun/bridgePreload.ts";
import {
  SERVER_READY_PREFIX,
  buildLocalServerEnv,
  resolveBundledBunExecutable,
  startLocalServerSubprocess,
} from "../src/bun/serverProcess.ts";
import { createDesktopRuntimeController } from "../src/bun/runtimeController.ts";
import {
  readRuntimePreference,
  resolveDesiredRuntimeMode,
  writeRuntimePreference,
} from "../src/bun/runtimePreference.ts";
import {
  buildWslServerLaunchScript,
  buildWslSpawnArgs,
  parseWslServerReadyLine,
} from "../src/bun/wslBackend.ts";
import { parseWslListVerbose } from "../src/bun/wslDistros.ts";

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("parseWslListVerbose", () => {
  it("parses UTF-16LE with BOM, strips NULs, and filters internal docker distros", () => {
    const rawText = [
      "  NAME                   STATE           VERSION",
      "* Ubuntu-24.04           Running         2",
      "  Debian                 Stopped         2",
      "  docker-desktop         Running         2",
      "  docker-desktop-data    Stopped         2",
      "  Ubuntu 22.04           Stopped         1",
    ].join("\r\n");
    const utf16WithBom = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(rawText, "utf16le"),
    ]);

    expect(parseWslListVerbose(utf16WithBom)).toEqual([
      { name: "Ubuntu-24.04", isDefault: true, state: "Running", version: 2 },
      { name: "Debian", isDefault: false, state: "Stopped", version: 2 },
      { name: "Ubuntu 22.04", isDefault: false, state: "Stopped", version: 1 },
    ]);
  });

  it("parses BOM-less UTF-16LE and UTF-8 outputs cleanly", () => {
    const bomlessUtf16 = Buffer.from("  NAME STATE VERSION\r\n* Arch Running 2\r\n", "utf16le");
    expect(parseWslListVerbose(bomlessUtf16)).toEqual([
      { name: "Arch", isDefault: true, state: "Running", version: 2 },
    ]);

    const utf8 = Buffer.from(
      "Windows Subsystem for Linux has no installed distributions.\n",
      "utf8",
    );
    expect(parseWslListVerbose(utf8)).toEqual([]);
  });
});

describe("runtime preferences and mode resolution", () => {
  const distros = [
    { name: "Ubuntu-24.04", isDefault: true, state: "Running", version: 2 },
    { name: "Debian", isDefault: false, state: "Stopped", version: 2 },
  ];

  it("reads and writes desktop-runtime.json preferences", () => {
    const dir = makeTempDir("scuttle-rt-pref-");
    expect(readRuntimePreference(dir)).toBeNull();
    writeRuntimePreference(dir, { mode: "wsl", wslDistro: "Debian" });
    expect(readRuntimePreference(dir)).toEqual({ mode: "wsl", wslDistro: "Debian" });
  });

  it("resolves priority: env > saved preference > build default > local", () => {
    expect(
      resolveDesiredRuntimeMode({
        platform: "linux",
        env: { SCUTTLE_RUNTIME_MODE: "wsl" },
        savedPreference: { mode: "wsl", wslDistro: "Debian" },
        buildDefaultWslDistro: "Ubuntu-24.04",
        availableDistros: distros,
      }),
    ).toEqual({ mode: "local", wslDistro: null });

    expect(
      resolveDesiredRuntimeMode({
        platform: "win32",
        env: { SCUTTLE_RUNTIME_MODE: "local" },
        savedPreference: { mode: "wsl", wslDistro: "Debian" },
        buildDefaultWslDistro: "Ubuntu-24.04",
        availableDistros: distros,
      }),
    ).toEqual({ mode: "local", wslDistro: "Debian" });

    expect(
      resolveDesiredRuntimeMode({
        platform: "win32",
        env: {},
        savedPreference: { mode: "local", wslDistro: "Debian" },
        buildDefaultWslDistro: "Ubuntu-24.04",
        availableDistros: distros,
      }),
    ).toEqual({ mode: "local", wslDistro: "Debian" });

    expect(
      resolveDesiredRuntimeMode({
        platform: "win32",
        env: {},
        savedPreference: null,
        buildDefaultWslDistro: "Ubuntu-24.04",
        availableDistros: distros,
      }),
    ).toEqual({ mode: "wsl", wslDistro: "Ubuntu-24.04" });

    expect(
      resolveDesiredRuntimeMode({
        platform: "win32",
        env: {},
        savedPreference: null,
        buildDefaultWslDistro: "NonExistent",
        availableDistros: distros,
      }),
    ).toEqual({ mode: "local", wslDistro: "Ubuntu-24.04" });
  });
});

describe("WSL launch script and ready parser", () => {
  it("quotes Windows paths for wslpath and configures WSL server env vars", () => {
    const script = buildWslServerLaunchScript({
      serverScriptWin: "C:\\Users\\Aidan's\\AppData\\Local\\wsl-server\\server.mjs",
      webDistWin: "C:\\App\\views\\mainview",
      skillsRootWin: "C:\\App\\astack",
      channel: "dev",
      preferredPort: 4312,
    });
    expect(script).toContain(
      "wslpath -u 'C:\\Users\\Aidan'\\''s\\AppData\\Local\\wsl-server\\server.mjs'",
    );
    expect(script).toContain('export SCUTTLE_HOST="127.0.0.1"');
    expect(script).toContain('export SCUTTLE_PORT="4312"');
    expect(script).toContain('export SCUTTLE_PORT_FALLBACK="1"');
    expect(script).toContain(
      'export SCUTTLE_DB_PATH="$HOME/.local/share/scuttle-dev/state.sqlite"',
    );
    expect(script).toContain('export SCUTTLE_EXIT_ON_STDIN_EOF="1"');
    expect(script).toContain('exec "$BUN_BIN" "$SERVER_SCRIPT"');
  });

  it("encodes WSL launch scripts via --exec + base64 so wsl.exe never mangles quotes or $VARs", () => {
    const script = buildWslServerLaunchScript({
      serverScriptWin: "C:\\Users\\Aidan's\\AppData\\Local\\wsl-server\\server.mjs",
      channel: "dev",
      preferredPort: 4312,
    });
    const args = buildWslSpawnArgs("Ubuntu-24.04", script);
    expect(args.slice(0, 6)).toEqual(["wsl.exe", "-d", "Ubuntu-24.04", "--exec", "bash", "-lc"]);
    const cmd = args[6]!;
    expect(cmd).not.toContain("\n");
    const match = /printf '%s' '([A-Za-z0-9+/=]+)' \| base64 -d/.exec(cmd);
    expect(match).not.toBeNull();
    expect(Buffer.from(match![1]!, "base64").toString("utf8")).toBe(script);
  });

  it("parses SCUTTLE_SERVER_READY stdout line", () => {
    expect(
      parseWslServerReadyLine(
        'SCUTTLE_SERVER_READY {"host":"127.0.0.1","port":4312,"url":"http://127.0.0.1:4312"}',
      ),
    ).toEqual({ host: "127.0.0.1", port: 4312, url: "http://127.0.0.1:4312" });
    expect(parseWslServerReadyLine("info: Scuttle server listening")).toBeNull();
  });
});

describe("createDesktopRuntimeController", () => {
  it("falls back to local server on WSL startup failure and switches cleanly via setPreference", async () => {
    const userDataDir = makeTempDir("scuttle-rt-ctrl-");
    const stopped: string[] = [];
    const navigated: string[] = [];
    const emitted: DesktopRuntimeState[] = [];
    let wslShouldFail = true;

    const controller = createDesktopRuntimeController({
      platform: "win32",
      userDataDir,
      buildDefaultWslDistro: "Ubuntu-24.04",
      listDistros: async () => [
        { name: "Ubuntu-24.04", isDefault: true, state: "Running", version: 2 },
      ],
      startLocalServer: async () => ({
        url: "http://127.0.0.1:4312",
        host: "127.0.0.1",
        port: 4312,
        stop: async () => {
          stopped.push("local");
        },
      }),
      startWslServer: async () => {
        if (wslShouldFail) {
          throw new Error("Bun runtime not found in this WSL distro.");
        }
        return {
          url: "http://127.0.0.1:4313",
          host: "127.0.0.1",
          port: 4313,
          stop: async () => {
            stopped.push("wsl");
          },
        };
      },
      onNavigate: (url) => navigated.push(url),
    });

    controller.subscribe((next) => emitted.push(next));
    await controller.startInitial();

    expect(controller.getServerUrl()).toBe("http://127.0.0.1:4312");
    expect(controller.getState().activeMode).toBe("local");
    expect(controller.getState().mode).toBe("wsl");
    expect(controller.getState().error).toContain("Bun runtime not found");

    wslShouldFail = false;
    const switched = await controller.setPreference({ mode: "wsl", wslDistro: "Ubuntu-24.04" });
    expect(stopped).toEqual(["local"]);
    expect(switched.activeMode).toBe("wsl");
    expect(switched.activeWslDistro).toBe("Ubuntu-24.04");
    expect(switched.error).toBeNull();
    expect(navigated).toEqual(["http://127.0.0.1:4313"]);
    expect(readRuntimePreference(userDataDir)).toEqual({
      mode: "wsl",
      wslDistro: "Ubuntu-24.04",
    });
    expect(emitted.some((s) => s.switching)).toBe(true);

    await controller.stop();
    expect(stopped).toEqual(["local", "wsl"]);
  });

  it("automatically restarts the active backend when the subprocess exits unexpectedly", async () => {
    const userDataDir = makeTempDir("scuttle-rt-restart-");
    let starts = 0;
    let triggerCrash: ((detail: string) => void) | null = null;
    const navigated: string[] = [];

    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir,
      startLocalServer: async () => {
        starts += 1;
        const port = 4400 + starts;
        return {
          url: `http://127.0.0.1:${port}`,
          host: "127.0.0.1",
          port,
          stop: async () => {},
          onUnexpectedExit: (listener) => {
            triggerCrash = listener;
            return () => {
              if (triggerCrash === listener) triggerCrash = null;
            };
          },
        };
      },
      startWslServer: async () => {
        throw new Error("unused");
      },
      onNavigate: (url) => navigated.push(url),
    });

    await controller.startInitial();
    expect(starts).toBe(1);
    expect(controller.getServerUrl()).toBe("http://127.0.0.1:4401");

    triggerCrash?.("Scuttle local server exited unexpectedly (1)");
    await Bun.sleep(600);

    expect(starts).toBe(2);
    expect(controller.getServerUrl()).toBe("http://127.0.0.1:4402");
    expect(navigated).toEqual(["http://127.0.0.1:4402"]);
    expect(controller.getState().error).toBeNull();

    await controller.stop();
  });
});

describe("isolated local server subprocess helpers", () => {
  it("resolves bun executable directly or from sibling launcher directory", () => {
    expect(
      resolveBundledBunExecutable(
        "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\bun.exe",
        "win32",
        () => false,
      ),
    ).toBe("C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\bun.exe");

    expect(
      resolveBundledBunExecutable(
        "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\launcher.exe",
        "win32",
        (p) => p === "C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\bun.exe",
      ),
    ).toBe("C:\\Users\\aidan\\AppData\\Local\\Scuttle\\DevApp\\bin\\bun.exe");

    expect(resolveBundledBunExecutable("/usr/local/bin/launcher", "linux", () => false)).toBeNull();
  });

  it("builds local server env and runs a managed local server subprocess", async () => {
    const env = buildLocalServerEnv({
      baseEnv: { PATH: "/bin" },
      dbPath: ":memory:",
      preferredPort: 4312,
      webDistDir: "/tmp/web",
      skillsRoot: "/tmp/astack",
    });
    expect(env.SCUTTLE_HOST).toBe("127.0.0.1");
    expect(env.SCUTTLE_PORT).toBe("4312");
    expect(env.SCUTTLE_PORT_FALLBACK).toBe("1");
    expect(env.SCUTTLE_EXIT_ON_STDIN_EOF).toBe("1");
    expect(env.SCUTTLE_WEB_DIST_DIR).toBe("/tmp/web");
    expect(env.SCUTTLE_ASTACK_DIR).toBe("/tmp/astack");

    const repoRoot = NodePath.resolve(import.meta.dir, "../../..");
    const logDir = NodePath.join(makeTempDir("scuttle-server-"), "logs");
    const server = await startLocalServerSubprocess({
      bunExecutable: process.execPath,
      serverScript: NodePath.join(repoRoot, "apps/server/src/main.ts"),
      dbPath: ":memory:",
      preferredPort: 0,
      logDir,
    });
    try {
      const res = await fetch(`${server.url}/api/health`);
      expect(res.status).toBe(200);
      expect(NodeFS.readFileSync(NodePath.join(logDir, "server.log"), "utf8")).toContain(
        SERVER_READY_PREFIX,
      );
    } finally {
      await server.stop();
    }
  });
});

describe("desktop bridge runtime methods and origin resolution", () => {
  it("exposes runtime methods and prefers http window.location.origin when serverUrl is set", async () => {
    const sentMessages: unknown[] = [];
    const win: {
      location?: { protocol: string; origin: string };
      __electrobunSendToHost?: (message: unknown) => void;
      __scuttleDesktopEmit?: (event: unknown) => void;
      scuttleDesktop?: DesktopBridge;
    } = {
      location: { protocol: "http:", origin: "http://127.0.0.1:4399" },
      __electrobunSendToHost: (msg) => sentMessages.push(msg),
    };
    const script = buildDesktopBridgePreload({
      platform: "win32",
      appVersion: "0.1.0-dev",
      serverUrl: "http://127.0.0.1:4312",
    });
    new Function("window", script)(win);
    const bridge = win.scuttleDesktop!;

    expect(bridge.info?.serverUrl).toBe("http://127.0.0.1:4399");
    const pending = bridge.setRuntimePreference?.({ mode: "wsl", wslDistro: "Ubuntu" });
    expect(sentMessages[0]).toMatchObject({
      kind: "runtime.set",
      mode: "wsl",
      wslDistro: "Ubuntu",
    });
    const reqId = (sentMessages[0] as { requestId: string }).requestId;
    win.__scuttleDesktopEmit?.({
      kind: "runtime-reply",
      requestId: reqId,
      state: {
        mode: "wsl",
        activeMode: "wsl",
        preferredWslDistro: "Ubuntu",
        activeWslDistro: "Ubuntu",
        availableDistros: [],
        wslAvailable: true,
        switching: false,
        error: null,
      },
    });
    expect((await pending)?.activeMode).toBe("wsl");
  });
});

describe("server config tilde expansion and HealthService platform metadata", () => {
  it("expands leading tilde in server config paths while preserving :memory:", () => {
    const home = NodeOS.homedir();
    const cfg = defaultServerConfig({
      dbPath: "~/.local/share/scuttle/state.sqlite",
      webDistDir: "~/dist",
      skillsRoot: "~/skills",
    });
    expect(cfg.dbPath).toBe(NodePath.join(home, ".local/share/scuttle/state.sqlite"));
    expect(cfg.dataDir).toBe(NodePath.join(home, ".local/share/scuttle"));
    expect(cfg.webDistDir).toBe(NodePath.join(home, "dist"));
    expect(cfg.skillsRoot).toBe(NodePath.join(home, "skills"));

    expect(defaultServerConfig({ dbPath: ":memory:" }).dbPath).toBe(":memory:");
  });

  it("prints SCUTTLE_SERVER_READY, falls back on EADDRINUSE, populates health platform/wslDistro, and exits on stdin EOF", async () => {
    const repoRoot = NodePath.resolve(import.meta.dir, "../../..");
    const occupied = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("occupied"),
    });

    try {
      const proc = Bun.spawn(["bun", "apps/server/src/main.ts"], {
        cwd: repoRoot,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          SCUTTLE_HOST: "127.0.0.1",
          SCUTTLE_PORT: String(occupied.port),
          SCUTTLE_PORT_FALLBACK: "1",
          SCUTTLE_DB_PATH: ":memory:",
          SCUTTLE_SEED_CWD_PROJECT: "0",
          SCUTTLE_EXIT_ON_STDIN_EOF: "1",
          SCUTTLE_DISABLE_STARTUP_PROBES: "1",
          WSL_DISTRO_NAME: "Ubuntu-Test",
        },
      });

      try {
        const reader = proc.stdout.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let ready: { host: string; port: number; url: string } | null = null;
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline && ready === null) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          for (const line of buffer.split(/\r?\n/)) {
            const parsed = parseWslServerReadyLine(line.trim());
            if (parsed !== null) {
              ready = parsed;
              break;
            }
          }
        }
        reader.releaseLock();

        expect(ready).not.toBeNull();
        expect(ready!.port).not.toBe(occupied.port);

        const healthRes = await fetch(`${ready!.url}/api/health`);
        expect(healthRes.status).toBe(200);
        const health = (await healthRes.json()) as {
          databaseReady: boolean;
          platform?: string;
          wslDistro?: string;
        };
        expect(health.databaseReady).toBe(true);
        expect(health.platform).toBe(process.platform);
        if (process.platform === "linux") {
          expect(health.wslDistro).toBe("Ubuntu-Test");
        }

        void proc.stdin.end();
        const exitCode = await Promise.race([proc.exited, Bun.sleep(5_000).then(() => -1)]);
        expect(exitCode).toBe(0);
      } finally {
        try {
          proc.kill();
        } catch {}
      }
    } finally {
      occupied.stop(true);
    }
  });
});
