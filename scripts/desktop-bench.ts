import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type RunningDesktopServer,
  spawnManagedScuttleServer,
  startLocalServerSubprocess,
} from "../apps/desktop/src/bun/serverProcess.ts";
import { createDesktopRuntimeController } from "../apps/desktop/src/bun/runtimeController.ts";
import { startWslScuttleServer } from "../apps/desktop/src/bun/wslBackend.ts";
import { findChromiumExecutable } from "../apps/server/src/services/browser/findChromium.ts";
import { REPO_ROOT, runChecked } from "./compile-desktop-shared.ts";
import { bundleServerEntrypoint } from "./desktop-payload.ts";

const RUNS = Number.parseInt(process.env.BENCH_RUNS ?? "5", 10);
const HANG_CAP_MS = 45_000;
const shimDir = process.env.BENCH_SHIM_DIR;

if (shimDir === undefined) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-bench-shims-"));
  const self = Bun.spawn([process.execPath, import.meta.path], {
    env: {
      ...process.env,
      BENCH_SHIM_DIR: dir,
      SCUTTLE_CHROMIUM_PATH: findChromiumExecutable() ?? "",
      HOME: dir,
      XDG_CACHE_HOME: NodePath.join(dir, ".cache"),
      PATH: `${dir}:${process.env.PATH ?? ""}`,
    },
    stdio: ["inherit", "inherit", "inherit"],
  });
  const code = await self.exited;
  NodeFS.rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}

const workRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-desktop-bench-"));
const stageDir = NodePath.join(workRoot, "app");
const webFixture = process.env.BENCH_WEB_FIXTURE;
const results: Record<string, unknown> = {};
const errors: string[] = [];

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

const percentile = (values: readonly number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? Number.NaN;
};

const summary = (values: readonly number[]) => ({
  median: Math.round(median(values) * 10) / 10,
  min: Math.round(Math.min(...values) * 10) / 10,
  max: Math.round(Math.max(...values) * 10) / 10,
  runs: values.length,
});

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    const state = NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1]?.[0];

    return state !== "Z";
  } catch {
    return false;
  }
};

const childPids = (parent: number): number[] =>
  NodeFS.readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      try {
        const stat = NodeFS.readFileSync(`/proc/${name}/stat`, "utf8");
        const ppid = Number.parseInt(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1] ?? "", 10);

        return ppid === parent ? [Number.parseInt(name, 10)] : [];
      } catch {
        return [];
      }
    });

const descendants = (root: number): number[] => {
  const found: number[] = [];
  const queue = [root];

  while (queue.length > 0) {
    const kids = childPids(queue.shift()!);
    found.push(...kids);
    queue.push(...kids);
  }

  return found;
};

const fileSize = (path: string) => (NodeFS.existsSync(path) ? NodeFS.statSync(path).size : 0);

const writeExecutable = (path: string, body: string) => {
  NodeFS.writeFileSync(path, body, { mode: 0o755 });
};

const prepare = async () => {
  if (webFixture === undefined || !NodeFS.existsSync(NodePath.join(webFixture, "index.html"))) {
    throw new Error("Set BENCH_WEB_FIXTURE to a built apps/web dist directory.");
  }

  NodeFS.cpSync(webFixture, NodePath.join(stageDir, "views/mainview"), { recursive: true });
  await bundleServerEntrypoint(NodePath.join(stageDir, "wsl-server"), runChecked);
  writeExecutable(
    NodePath.join(shimDir, "wslpath"),
    '#!/bin/sh\n[ "$1" = "-u" ] && shift\necho "$1"\n',
  );
  writeExecutable(
    NodePath.join(shimDir, "wsl.exe"),
    `#!/bin/sh\nexport HOME="$(cat ${NodePath.join(shimDir, "distro-home")})"\nexport XDG_CACHE_HOME="$HOME/.cache"\nwhile [ "$1" != "--exec" ]; do shift; done\nshift\nexec "$@"\n`,
  );
  writeExecutable(NodePath.join(shimDir, "bun"), `#!/bin/sh\nexec ${process.execPath} "$@"\n`);
  process.env.DO_NOT_TRACK = "1";
  process.env.SCUTTLE_GITHUB_ISSUE_SYNC = "off";
};

const freshHome = (label: string) => {
  const home = NodePath.join(workRoot, `home-${label}-${crypto.randomUUID().slice(0, 6)}`);
  NodeFS.mkdirSync(home, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(shimDir, "distro-home"), home);

  return home;
};

const launchWsl = () =>
  startWslScuttleServer({
    distro: "bench",
    serverScriptWin: NodePath.join(stageDir, "wsl-server/server.mjs"),
    webDistWin: NodePath.join(stageDir, "views/mainview"),
    channel: "stable",
    preferredPort: 0,
  });

const timed = async <T>(task: () => Promise<T>) => {
  const started = performance.now();
  const value = await task();

  return { value, ms: performance.now() - started };
};

const fetchAllAssets = async (server: RunningDesktopServer) => {
  const root = NodePath.join(stageDir, "views/mainview");
  const files = (NodeFS.readdirSync(root, { recursive: true }) as string[]).filter((entry) =>
    NodeFS.statSync(NodePath.join(root, entry)).isFile(),
  );
  const { value: failures, ms } = await timed(async () => {
    let failed = 0;

    for (const file of files) {
      const response = await fetch(`${server.url}/${file.split(NodePath.sep).join("/")}`);
      const body = await response.arrayBuffer();
      if (!response.ok || body.byteLength !== NodeFS.statSync(NodePath.join(root, file)).size) {
        failed += 1;
      }
    }

    return failed;
  });

  if (failures > 0) errors.push(`assets: ${failures} of ${files.length} failed`);

  return { ms, files: files.length };
};

const benchWslLaunch = async () => {
  const cold: number[] = [];
  const warm: number[] = [];
  const assets: number[] = [];

  for (let run = 0; run < RUNS; run += 1) {
    freshHome("wsl");

    for (const bucket of [cold, warm]) {
      const { value: server, ms } = await timed(launchWsl);
      bucket.push(ms);
      if (bucket === warm) assets.push((await fetchAllAssets(server)).ms);
      await server.stop();
    }
  }

  results.wslLaunchColdMs = summary(cold);
  results.wslLaunchWarmMs = summary(warm);
  results.assetFetch239Ms = summary(assets);
};

const createProject = async (server: RunningDesktopServer, home: string) => {
  const response = await fetch(`${server.url}/api/projects`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "bench", path: home }),
  });
  if (response.status !== 201) errors.push(`create project: HTTP ${response.status}`);
  await response.text();
};

const benchShutdown = async () => {
  const stopMs: number[] = [];
  const walBytes: number[] = [];

  for (let run = 0; run < RUNS; run += 1) {
    const home = freshHome("shutdown");
    const server = await launchWsl();
    await createProject(server, home);
    stopMs.push((await timed(() => server.stop())).ms);
    walBytes.push(fileSize(NodePath.join(home, ".local/share/scuttle/state.sqlite-wal")));
  }

  results.shutdownStopMs = summary(stopMs);
  results.shutdownWalBytes = summary(walBytes);
};

const serverPid = () =>
  descendants(process.pid).find((pid) => {
    try {
      return NodeFS.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("server.mjs");
    } catch {
      return false;
    }
  });

const benchSignalShutdown = async () => {
  const walBytes: number[] = [];
  const hungStopMs: number[] = [];

  for (let run = 0; run < RUNS; run += 1) {
    const home = freshHome("sighup");
    const server = await launchWsl();
    await createProject(server, home);
    const pid = serverPid()!;
    process.kill(pid, "SIGHUP");
    const deadline = performance.now() + 10_000;
    while (isAlive(pid) && performance.now() < deadline) await Bun.sleep(20);
    walBytes.push(fileSize(NodePath.join(home, ".local/share/scuttle/state.sqlite-wal")));
    await server.stop();
  }

  for (let run = 0; run < Math.min(RUNS, 2); run += 1) {
    freshHome("hung");
    const server = await launchWsl();
    const pid = serverPid()!;
    process.kill(pid, "SIGSTOP");
    const { ms } = await timed(() => Promise.race([server.stop(), Bun.sleep(HANG_CAP_MS)]));
    hungStopMs.push(ms);
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }

  results.sighupWalBytes = summary(walBytes);
  results.stopHungServerMs = summary(hungStopMs);
};

const FAKE_SERVER = `
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ pid: process.pid }) });
process.stdout.write("SCUTTLE_SERVER_READY " + JSON.stringify({ host: "127.0.0.1", port: server.port, url: "http://127.0.0.1:" + server.port }) + "\\n");
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
`;

const healthPid = async (url: string): Promise<number | null> => {
  if (url.length === 0) return null;

  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(250) });
    const body = (await response.json()) as { readonly pid: number };

    return body.pid;
  } catch {
    return null;
  }
};

const benchRecovery = async (signal: "SIGKILL" | "SIGSTOP", runs: number) => {
  const fakePath = NodePath.join(workRoot, "fake-server.ts");
  NodeFS.writeFileSync(fakePath, FAKE_SERVER);
  const samples: number[] = [];
  let unrecovered = 0;

  for (let run = 0; run < runs; run += 1) {
    const controller = createDesktopRuntimeController({
      platform: "linux",
      userDataDir: freshHome("recovery"),
      startLocalServer: () =>
        spawnManagedScuttleServer({ cmd: [process.execPath, fakePath], label: "bench server" }),
      startWslServer: () => Promise.reject(new Error("unused")),
      onNavigate: () => {},
    });
    await controller.startInitial();
    const victim = (await healthPid(controller.getServerUrl()))!;
    const started = performance.now();
    process.kill(victim, signal);
    let recovered = false;

    while (performance.now() - started < HANG_CAP_MS) {
      const pid = await healthPid(controller.getServerUrl());
      if (pid !== null && pid !== victim) {
        recovered = true;
        break;
      }
      await Bun.sleep(25);
    }

    samples.push(recovered ? performance.now() - started : HANG_CAP_MS);
    if (!recovered) unrecovered += 1;
    try {
      process.kill(victim, "SIGKILL");
    } catch {}
    await controller.stop();
  }

  return { ...summary(samples), unrecovered };
};

const BROWSER_CHILD = (engineModule: string) => `
import { CdpBrowserEngine } from ${JSON.stringify(engineModule)};
const engine = new CdpBrowserEngine();
await engine.newPage({ width: 200, height: 200 });
process.stdout.write("READY\\n");
setInterval(() => {}, 1000);
`;

const benchBrowserLeak = async () => {
  const childPath = NodePath.join(workRoot, "browser-child.ts");
  NodeFS.writeFileSync(
    childPath,
    BROWSER_CHILD(NodePath.join(REPO_ROOT, "apps/server/src/services/browser/CdpBrowserEngine.ts")),
  );
  const child = Bun.spawn([process.execPath, childPath], { stdout: "pipe", stderr: "inherit" });
  const reader = child.stdout.getReader();
  await reader.read();
  const browserTree = descendants(child.pid);
  if (browserTree.length === 0) errors.push("browser leak: the child never started Chromium");
  child.kill("SIGKILL");
  await child.exited;
  await Bun.sleep(500);
  const orphanedAfterCrash = browserTree.filter(isAlive).length;
  freshHome("leak");
  const next = await startLocalServerSubprocess({
    bunExecutable: process.execPath,
    serverScript: NodePath.join(stageDir, "wsl-server/server.mjs"),
    dbPath: NodePath.join(workRoot, `leak-${crypto.randomUUID().slice(0, 6)}.sqlite`),
    preferredPort: 0,
  });
  await Bun.sleep(1_000);
  const leakedAfterRestart = browserTree.filter(isAlive);
  await next.stop();

  for (const pid of leakedAfterRestart) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }

  results.browserLeak = {
    browserProcesses: browserTree.length,
    orphanedAfterCrash,
    leakedAfterNextStart: leakedAfterRestart.length,
  };
};

const BRIDGE_TARGET = `
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  if (request.method !== "POST") return new Response(null, { status: 204 });
  const body = await request.json();
  return Response.json({ jsonrpc: "2.0", id: body.id, result: { echo: body.params } }, { headers: { "mcp-session-id": "bench" } });
} });
process.stdout.write(server.port + "\\n");
`;

const benchBridge = async () => {
  const targetPath = NodePath.join(workRoot, "bridge-target.ts");
  NodeFS.writeFileSync(targetPath, BRIDGE_TARGET);
  const target = Bun.spawn([process.execPath, targetPath], { stdout: "pipe" });
  const port = Number.parseInt(
    new TextDecoder().decode((await target.stdout.getReader().read()).value),
    10,
  );
  const bridge = Bun.spawn(
    [process.execPath, NodePath.join(stageDir, "wsl-server/stdioBridge.mjs")],
    {
      env: { ...process.env, SCUTTLE_MCP_ENDPOINT: `http://127.0.0.1:${port}/mcp` },
      stdin: "pipe",
      stdout: "pipe",
    },
  );
  const waiting = new Map<number, (line: string) => void>();
  let received = 0;
  let bad = 0;

  void (async () => {
    const decoder = new TextDecoder();
    let buffer = "";

    for await (const chunk of bridge.stdout) {
      buffer += decoder.decode(chunk, { stream: true });

      for (let idx = buffer.indexOf("\n"); idx !== -1; idx = buffer.indexOf("\n")) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        received += 1;
        const parsed = JSON.parse(line) as { readonly id: number; readonly error?: unknown };
        if (parsed.error !== undefined) bad += 1;
        waiting.get(parsed.id)?.(line);
      }
    }
  })();

  const request = (id: number, payload = "x") =>
    `${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { payload } })}\n`;
  const latencies: number[] = [];

  for (let id = 1; id <= 300; id += 1) {
    const answered = new Promise<string>((resolve) => waiting.set(id, resolve));
    const started = performance.now();
    bridge.stdin.write(request(id));
    bridge.stdin.flush();
    await answered;
    if (id > 20) latencies.push(performance.now() - started);
  }

  const burstSize = 3_000;
  const burstStart = performance.now();
  const lastAnswered = new Promise<string>((resolve) => waiting.set(100_000 + burstSize, resolve));
  bridge.stdin.write(
    Array.from({ length: burstSize }, (_, index) => request(100_001 + index, "y".repeat(256))).join(
      "",
    ),
  );
  bridge.stdin.flush();
  await Promise.race([lastAnswered, Bun.sleep(30_000)]);
  const burstMs = performance.now() - burstStart;
  const expected = 300 + burstSize;
  const exitStart = performance.now();
  bridge.stdin.end();
  await Promise.race([bridge.exited, Bun.sleep(10_000)]);
  const exitMs = performance.now() - exitStart;
  bridge.kill("SIGKILL");
  target.kill("SIGKILL");

  if (received !== expected || bad > 0) {
    errors.push(`bridge: ${received}/${expected} responses, ${bad} errors`);
  }

  results.bridgeRpc = {
    p50Ms: Math.round(percentile(latencies, 0.5) * 100) / 100,
    p95Ms: Math.round(percentile(latencies, 0.95) * 100) / 100,
    burstMs: Math.round(burstMs),
    burstRequests: burstSize,
    eofExitMs: Math.round(exitMs),
  };
};

const leakedProcesses = () => descendants(process.pid).filter(isAlive);

try {
  await prepare();
  await benchWslLaunch();
  await benchShutdown();
  await benchSignalShutdown();
  await benchBridge();
  results.recoveryKillMs = await benchRecovery("SIGKILL", RUNS);
  results.recoveryHangMs = await benchRecovery("SIGSTOP", Math.min(RUNS, 2));
  await benchBrowserLeak();
  await Bun.sleep(500);
  results.leakedChildren = leakedProcesses().length;
} catch (error) {
  errors.push(error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  results.errors = errors;
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  NodeFS.rmSync(workRoot, { recursive: true, force: true });
}

process.exit(errors.length > 0 ? 1 : 0);
