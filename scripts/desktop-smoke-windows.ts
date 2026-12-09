import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { log, REPO_ARTIFACTS_DIR } from "./compile-desktop-shared.ts";
import type { MacCheck as SmokeCheck } from "./desktop-macos.ts";
import { withPrivateTempDir } from "./desktop-payload.ts";
import { installNsisSilently, uninstallNsisSilently } from "./desktop-unpack.ts";
import { findOne, parseReadyUrl, reportChecks } from "./desktop-verify-shared.ts";
import { runPowerShell } from "./desktop-wsl.ts";
import { resolveBundleLayout } from "./e2e/desktopBundle.ts";
import { isRecord } from "./e2e/json.ts";

const USAGE = `Usage: bun scripts/desktop-smoke-windows.ts [options]

Launches the real Scuttle.exe (Tauri + WebView2) on isolated state, waits for desktop.log to
record app-start and backend-started, checks /api/health on the bundled server, then closes the
window the way a user does and requires the app to exit cleanly. Runs only on Windows, in a
desktop session, with no other Scuttle running.

Options:
  --artifacts <dir>        Directory with the *-setup.exe to install (default: apps/desktop/artifacts)
  --bundle <dir>           Use an already installed or unpacked app folder instead of installing
  --boot-timeout <ms>      Longest wait for app-start and backend-started (default: 25000)
  --exit-timeout <ms>      Longest wait for Scuttle.exe to exit after the close (default: 15000)
  --help                   Show this help
`;

const APP_IDENTIFIER = "dev.scuttle.app";
const FAILURE_EVENTS = new Set(["renderer-error", "backend-start-failed"]);
const POLL_MS = 250;
const SERVER_STOP_MS = 5_000;

interface DesktopEvent {
  readonly event: string;
  readonly detail: unknown;
}

interface LogCursor {
  readonly dir: string;
  readonly offsets: Map<string, number>;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const parsePositive = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0)
    throw new Error(`${name} must be a whole number of milliseconds above 0 (got ${value}).`);
  return parsed;
};

const sizeOf = (file: string) => (NodeFS.existsSync(file) ? NodeFS.statSync(file).size : 0);

/** Tauri resolves its data folder with the Windows known-folder API, which may ignore LOCALAPPDATA, so both candidates are watched. */
const logDirs = (isolatedLocalAppData: string): ReadonlyArray<string> =>
  [isolatedLocalAppData, process.env.LOCALAPPDATA]
    .filter((root): root is string => root !== undefined && root.length > 0)
    .map((root) => NodePath.join(root, APP_IDENTIFIER, "logs"));

const openCursors = (dirs: ReadonlyArray<string>): ReadonlyArray<LogCursor> =>
  dirs.map((dir) => ({
    dir,
    offsets: new Map(
      ["desktop.log", "server.log"].map((name) => [name, sizeOf(NodePath.join(dir, name))]),
    ),
  }));

const readSince = (cursor: LogCursor, name: string): string => {
  const file = NodePath.join(cursor.dir, name);
  if (!NodeFS.existsSync(file)) return "";
  const text = NodeFS.readFileSync(file);
  const offset = cursor.offsets.get(name) ?? 0;
  return text.subarray(text.length < offset ? 0 : offset).toString("utf8");
};

const parseEvents = (text: string): ReadonlyArray<DesktopEvent> =>
  text.split("\n").flatMap((line) => {
    try {
      const entry: unknown = JSON.parse(line);
      return isRecord(entry) && typeof entry.event === "string"
        ? [{ event: entry.event, detail: entry.detail }]
        : [];
    } catch {
      return [];
    }
  });

const startedBy = (pid: number) => (event: DesktopEvent) =>
  event.event === "app-start" && isRecord(event.detail) && event.detail.pid === pid;

/** The events this launch wrote: everything after its own app-start line, in whichever log folder it used. */
const launchEvents = (cursors: ReadonlyArray<LogCursor>, pid: number) => {
  for (const cursor of cursors) {
    const events = parseEvents(readSince(cursor, "desktop.log"));
    const start = events.findIndex(startedBy(pid));
    if (start >= 0) return { cursor, events: events.slice(start) };
  }
  return null;
};

const describeEvent = (event: DesktopEvent | undefined) =>
  event === undefined ? "none" : `${event.event} ${JSON.stringify(event.detail)}`.slice(0, 400);

const waitForBoot = async (
  cursors: ReadonlyArray<LogCursor>,
  app: Bun.Subprocess,
  bootTimeoutMs: number,
) => {
  const deadline = Date.now() + bootTimeoutMs;
  while (Date.now() < deadline) {
    if (app.exitCode !== null)
      return {
        ok: false,
        detail: `Scuttle.exe exited with ${app.exitCode} while booting`,
        launch: null,
      } as const;
    const launch = launchEvents(cursors, app.pid);
    const failure = launch?.events.find((event) => FAILURE_EVENTS.has(event.event));
    if (failure !== undefined)
      return { ok: false, detail: describeEvent(failure), launch } as const;
    const started = launch?.events.find((event) => event.event === "backend-started");
    if (started !== undefined) {
      const error = isRecord(started.detail) ? started.detail.error : undefined;
      const ok = error === null || error === undefined;
      return { ok, detail: describeEvent(started), launch } as const;
    }
    await Bun.sleep(POLL_MS);
  }
  const launch = launchEvents(cursors, app.pid);
  const last = launch?.events.at(-1);
  return {
    ok: false,
    detail: `no backend-started within ${bootTimeoutMs}ms (last event: ${describeEvent(last)})`,
    launch,
  } as const;
};

const serverUrl = (cursor: LogCursor): string | null =>
  readSince(cursor, "server.log")
    .split("\n")
    .map((line) => parseReadyUrl(line.trim()))
    .find((url) => url !== null) ?? null;

const healthStatus = async (url: string): Promise<number | string> => {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5_000) });
    return response.status;
  } catch (error) {
    return errorText(error);
  }
};

/**
 * Sends WM_CLOSE directly to the real "Scuttle" main window. Process.CloseMainWindow() cannot be
 * used here because tao and tauri-plugin-single-instance create 0x0 WS_VISIBLE|WS_EX_TOOLWINDOW
 * helper windows first, which .NET picks as MainWindowHandle instead of the app window.
 */
const closeLikeAUser = async (pid: number): Promise<string> => {
  const script = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class ScuttleWinClose {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  public static string CloseMain(uint targetPid) {
    const int GWL_EXSTYLE = -20;
    const int WS_EX_TOOLWINDOW = 0x00000080;
    const uint WM_CLOSE = 0x0010;
    var found = new List<string>();
    IntPtr match = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint wp = 0;
      GetWindowThreadProcessId(hWnd, out wp);
      if (wp != targetPid) return true;
      var sb = new StringBuilder(256);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString();
      int ex = GetWindowLong(hWnd, GWL_EXSTYLE);
      bool tool = (ex & WS_EX_TOOLWINDOW) != 0;
      found.Add(title + (tool ? "[tool]" : ""));
      if (!tool && title == "Scuttle") match = hWnd;
      else if (match == IntPtr.Zero && !tool && title.Length > 0) match = hWnd;
      return true;
    }, IntPtr.Zero);
    if (match != IntPtr.Zero && PostMessage(match, WM_CLOSE, IntPtr.Zero, IntPtr.Zero)) {
      return "WM_CLOSE(Scuttle)";
    }
    return "none:" + string.Join(",", found);
  }
}
"@
[ScuttleWinClose]::CloseMain(${pid})
`;
  const closed = (await runPowerShell(script)).trim();
  if (closed.startsWith("WM_CLOSE")) return closed;
  await runPowerShell(`taskkill.exe /PID ${pid} | Out-Null`);
  return `taskkill (${closed})`;
};

const exitsWithin = async (app: Bun.Subprocess, ms: number) =>
  Promise.race([app.exited.then(() => true), Bun.sleep(ms).then(() => false)]);

const forceKill = async (app: Bun.Subprocess) => {
  if (app.exitCode !== null) return;
  await runPowerShell(`taskkill.exe /F /T /PID ${app.pid} 2>&1 | Out-Null`).catch(() => undefined);
  app.kill();
  await exitsWithin(app, 5_000);
};

const serverStops = async (url: string) => {
  const deadline = Date.now() + SERVER_STOP_MS;
  while (Date.now() < deadline) {
    if (typeof (await healthStatus(url)) === "string") return true;
    await Bun.sleep(POLL_MS);
  }
  return false;
};

const printLogTail = (cursor: LogCursor | undefined) => {
  if (cursor === undefined) return;
  for (const name of ["desktop.log", "server.log"]) {
    const tail = readSince(cursor, name).trimEnd().split("\n").slice(-40).join("\n");
    log(`--- ${name} (this launch, last 40 lines) ---\n${tail}`);
  }
};

const smokeLaunch = async (
  executable: string,
  workDir: string,
  timeouts: { readonly boot: number; readonly exit: number },
) => {
  const localAppData = NodePath.join(workDir, "LocalAppData");
  const stateDir = NodePath.join(workDir, "state");
  NodeFS.mkdirSync(localAppData, { recursive: true });
  NodeFS.mkdirSync(stateDir, { recursive: true });
  const cursors = openCursors(logDirs(localAppData));
  const checks: SmokeCheck[] = [];
  const app = Bun.spawn([executable], {
    cwd: workDir,
    env: {
      ...process.env,
      LOCALAPPDATA: localAppData,
      SCUTTLE_DB_PATH: NodePath.join(stateDir, "state.sqlite"),
      SCUTTLE_PORT: "0",
      SCUTTLE_TELEMETRY: "0",
      SCUTTLE_SEED_CWD_PROJECT: "0",
    },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  let cursor: LogCursor | undefined;
  try {
    const boot = await waitForBoot(cursors, app, timeouts.boot);
    cursor = boot.launch?.cursor;
    checks.push({
      label: "desktop.log records app-start for this launch",
      ok: boot.launch !== null,
      detail: cursor?.dir ?? "no app-start",
    });
    checks.push({
      label: `backend starts within ${timeouts.boot}ms with no renderer or backend errors`,
      ok: boot.ok,
      detail: boot.detail,
    });
    if (!boot.ok || cursor === undefined) return checks;

    const url = serverUrl(cursor);
    const health =
      url === null ? "no SCUTTLE_SERVER_READY line in server.log" : await healthStatus(url);
    checks.push({
      label: "bundled server answers /api/health with 200",
      ok: health === 200,
      detail: `${url ?? "?"} -> ${health}`,
    });

    const via = await closeLikeAUser(app.pid);
    const exited = await exitsWithin(app, timeouts.exit);
    checks.push({
      label: `Scuttle.exe exits within ${timeouts.exit}ms of a window close`,
      ok: exited,
      detail: exited ? `via ${via}` : `still running ${timeouts.exit}ms after ${via}`,
    });
    if (!exited) return checks;
    checks.push({
      label: "Scuttle.exe exits with code 0",
      ok: app.exitCode === 0,
      detail: `exit code ${app.exitCode}`,
    });
    const quit =
      launchEvents([cursor], app.pid)?.events.some((event) => event.event === "quit-requested") ===
      true;
    checks.push({
      label: "desktop.log records quit-requested",
      ok: quit,
      detail: quit ? "logged" : "missing",
    });
    if (url !== null) {
      const stopped = await serverStops(url);
      checks.push({
        label: `bundled server stops within ${SERVER_STOP_MS}ms of the app`,
        ok: stopped,
        detail: url,
      });
    }
    return checks;
  } catch (error) {
    checks.push({ label: "smoke launch runs to the end", ok: false, detail: errorText(error) });
    return checks;
  } finally {
    await forceKill(app);
    if (checks.some((check) => !check.ok)) printLogTail(cursor);
  }
};

const withInstalledApp = async (
  options: { readonly bundle: string | undefined; readonly artifacts: string },
  workDir: string,
  use: (installDir: string) => Promise<ReadonlyArray<SmokeCheck>>,
): Promise<ReadonlyArray<SmokeCheck>> => {
  if (options.bundle !== undefined) return use(NodePath.resolve(options.bundle));
  const setup = findOne(options.artifacts, /-setup\.exe$/);
  const installDir = NodePath.join(workDir, "Scuttle Smoke");
  log(`=== Installing ${setup} into ${installDir} ===`);
  await installNsisSilently(setup, installDir);
  try {
    return await use(installDir);
  } finally {
    await uninstallNsisSilently(installDir, { wait: true }).catch((error: unknown) =>
      log(`uninstall failed: ${errorText(error)}`),
    );
  }
};

const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      artifacts: { type: "string" },
      bundle: { type: "string" },
      "boot-timeout": { type: "string" },
      "exit-timeout": { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (process.platform !== "win32") {
    log("desktop-smoke-windows needs Windows: it launches Scuttle.exe in WebView2.");
    return 1;
  }

  const timeouts = {
    boot: parsePositive(values["boot-timeout"], 25_000, "--boot-timeout"),
    exit: parsePositive(values["exit-timeout"], 15_000, "--exit-timeout"),
  };
  const options = {
    bundle: values.bundle,
    artifacts: NodePath.resolve(values.artifacts ?? REPO_ARTIFACTS_DIR),
  };
  const checks = await withPrivateTempDir("scuttle-windows-smoke-", (workDir) =>
    withInstalledApp(options, workDir, (installDir) => {
      const { executable } = resolveBundleLayout(installDir);
      log(`=== Launching ${executable} ===`);
      return smokeLaunch(executable, workDir, timeouts);
    }),
  );
  return reportChecks(checks, "Windows desktop smoke test");
};

process.exitCode = await main(process.argv.slice(2));
