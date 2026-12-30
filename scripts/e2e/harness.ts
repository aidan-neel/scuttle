import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { startConnectStub } from "../../apps/cli/tests/connectStub.ts";
import { superviseProvider } from "../../apps/server/src/providers/providerTree.ts";
import { findChromiumExecutable } from "../../apps/server/src/services/browser/findChromium.ts";
import type { DesktopBundleLayout } from "./desktopBundle.ts";
import { asRecord, getNumber, getString, isRecord, type JsonRecord } from "./json.ts";

export const REPO_ROOT = NodePath.resolve(import.meta.dir, "../..");
const WEB_DIR = NodePath.join(REPO_ROOT, "apps/web");
const SERVER_MAIN = NodePath.join(REPO_ROOT, "apps/server/src/main.ts");

export type WebMode = "vite" | "dist" | "none" | DesktopBundleLayout;
type HomeMode = "isolated" | "linked";

interface HarnessOptions {
  readonly web: WebMode;
  readonly home: HomeMode;
  readonly startupProbes: boolean;
  readonly keepTemp: boolean;
  readonly log: (line: string) => void;
  /** Extra server environment, such as SCUTTLE_CONNECT_URL for a fake Connect server. */
  readonly env?: Readonly<Record<string, string>>;
  /** Another checkout's server entrypoint, such as a baseline worktree for an A/B benchmark. */
  readonly serverMain?: string;
}

interface ApiResult {
  readonly status: number;
  readonly body: unknown;
}

interface EventStream {
  readonly events: ReadonlyArray<JsonRecord>;
  readonly waitFor: (
    predicate: (event: JsonRecord) => boolean,
    timeoutMs?: number,
  ) => Promise<JsonRecord>;
  readonly close: () => void;
}

export interface Harness {
  readonly tempRoot: string;
  readonly dbPath: string;
  readonly dataDir: string;
  readonly homeDir: string;
  readonly serverUrl: string;
  readonly webUrl: string | null;
  /** The in-memory Scuttle Connect stub the server talks to instead of the real service. */
  readonly connectUrl: string;
  readonly api: (method: string, path: string, body?: unknown) => Promise<ApiResult>;
  readonly apiOk: (method: string, path: string, body?: unknown) => Promise<unknown>;
  readonly events: () => Promise<EventStream>;
  readonly sqlite: () => Database;
  readonly stop: () => Promise<void>;
}

const LINKED_HOME_ENTRIES = [
  ".claude",
  ".claude.json",
  ".codex",
  ".config",
  ".gitconfig",
  ".git-credentials",
  ".ssh",
  ".local",
  ".bun",
  ".cargo",
  ".rustup",
  ".npm",
  ".nvm",
  ".cache",
];
const ISOLATED_HOME_ENTRIES = [".gitconfig", ".local", ".bun", ".cargo", ".rustup"];

const assertIsolatedPath = (candidate: string) => {
  const resolved = NodePath.resolve(candidate);
  const forbidden = [
    NodePath.join(REPO_ROOT, "apps/server/.scuttle"),
    NodePath.join(REPO_ROOT, ".scuttle"),
    NodePath.join(NodeOS.homedir(), ".scuttle"),
  ];
  for (const root of forbidden) {
    if (resolved === root || resolved.startsWith(`${root}${NodePath.sep}`)) {
      throw new Error(`Refusing to use non-isolated Scuttle path: ${resolved}`);
    }
  }
};

const prepareHome = (homeDir: string, mode: HomeMode) => {
  NodeFS.mkdirSync(homeDir, { recursive: true });
  if (process.platform === "win32" && mode === "isolated") return;
  const realHome = NodeOS.homedir();
  const entries = mode === "linked" ? LINKED_HOME_ENTRIES : ISOLATED_HOME_ENTRIES;
  for (const entry of entries) {
    const source = NodePath.join(realHome, entry);
    if (!NodeFS.existsSync(source)) continue;
    NodeFS.symlinkSync(source, NodePath.join(homeDir, entry));
  }
};

const PASSTHROUGH_SCUTTLE_ENV = new Set(["SCUTTLE_CHROMIUM_PATH", "SCUTTLE_ASTACK_DIR"]);

const inheritedEnv = (): Record<string, string> => {
  // The server's own search looks in its isolated home, where no browser is installed.
  const chromium = findChromiumExecutable();
  const env: Record<string, string> = chromium ? { SCUTTLE_CHROMIUM_PATH: chromium } : {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (key.startsWith("SCUTTLE_") && !PASSTHROUGH_SCUTTLE_ENV.has(key)) continue;
    env[key] = value;
  }
  return env;
};

const freePort = (): number => {
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const port = listener.port;
  listener.stop(true);
  return port;
};

const readLinesUntil = async (
  stream: ReadableStream<Uint8Array>,
  match: (line: string) => string | null,
  sink: (line: string) => void,
  timeoutMs: number,
): Promise<string> => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let found: string | null = null;
  const deadline = Date.now() + timeoutMs;
  while (found === null) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(`Timed out after ${timeoutMs}ms waiting for readiness`);
    const chunk = await Promise.race([
      reader.read(),
      Bun.sleep(remaining).then(() => ({ done: true, value: undefined })),
    ]);
    if (chunk.done) {
      if (Date.now() >= deadline) continue;
      throw new Error("Process exited before reporting readiness");
    }
    buffer += decoder.decode(chunk.value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      sink(line);
      found ??= match(line);
      newline = buffer.indexOf("\n");
    }
  }
  void (async () => {
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        for (const line of decoder.decode(next.value, { stream: true }).split("\n")) {
          if (line.length > 0) sink(line);
        }
      }
    } catch {}
  })();
  return found;
};

const pipeToFile = (stream: ReadableStream<Uint8Array>, file: string) => {
  const writer = Bun.file(file).writer();
  void (async () => {
    try {
      for await (const chunk of stream) writer.write(chunk);
    } catch {}
    await writer.end();
  })();
};

const stopProcess = async (proc: Bun.Subprocess) => {
  try {
    if (proc.stdin !== undefined && typeof proc.stdin !== "number") void proc.stdin.end();
  } catch {}
  try {
    proc.kill("SIGTERM");
  } catch {}
  const exited = await Promise.race([
    proc.exited.then(() => true),
    Bun.sleep(5_000).then(() => false),
  ]);
  if (!exited) proc.kill("SIGKILL");
};

/**
 * Stops Vite with everything it started. `bun x` runs Vite as a child, and on Windows killing the
 * launcher leaves that child running, so there a job object ends both, also when this run dies.
 */
const viteStopper = (vite: Bun.Subprocess): (() => Promise<void>) => {
  if (process.platform !== "win32") return () => stopProcess(vite);

  const tree = superviseProvider(vite);
  return async () => {
    if (!(await tree.stop())) throw new Error(`Vite (pid ${vite.pid}) is still running.`);
  };
};

const writeViteConfig = (tempRoot: string): string => {
  const configPath = NodePath.join(tempRoot, "vite.e2e.config.mts");
  const baseConfig = JSON.stringify(NodePath.join(WEB_DIR, "vite.config.ts"));
  const cacheDir = JSON.stringify(NodePath.join(tempRoot, "vite-cache"));
  const root = JSON.stringify(WEB_DIR);
  NodeFS.writeFileSync(
    configPath,
    [
      `import base from ${baseConfig};`,
      `export default (env) => {`,
      `  const resolved = typeof base === "function" ? base(env) : base;`,
      `  return { ...resolved, root: ${root}, cacheDir: ${cacheDir}, clearScreen: false };`,
      `};`,
      "",
    ].join("\n"),
  );
  return configPath;
};

const waitForHttp = async (url: string, timeoutMs: number) => {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await Bun.sleep(250);
  }
  throw new Error(`Timed out waiting for ${url}: ${lastError}`);
};

const assertServesIndex = async (url: string, webDistDir: string) => {
  const served = await (await fetch(url)).text();
  if (served !== NodeFS.readFileSync(NodePath.join(webDistDir, "index.html"), "utf8")) {
    throw new Error(`${url} does not serve ${webDistDir}/index.html`);
  }
};

// Scenarios predate the one-time skills prompt; resolving it keeps it off the controls they click.
const resolveSkillsPrompt = async (serverUrl: string) => {
  const res = await fetch(`${serverUrl}/api/skill-settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ optInPromptResolved: true }),
  });
  if (!res.ok) throw new Error(`Could not resolve the skills prompt: HTTP ${res.status}`);
};

const parseReadyLine = (line: string): string | null => {
  const prefix = "SCUTTLE_SERVER_READY ";
  if (!line.startsWith(prefix)) return null;
  const payload = asRecord(JSON.parse(line.slice(prefix.length)), "ready");
  getNumber(payload, "port", "ready");
  return getString(payload, "url", "ready");
};

const connectEvents = async (serverUrl: string): Promise<EventStream> => {
  const ws = new WebSocket(`${serverUrl.replace(/^http/, "ws")}/ws`);
  const events: JsonRecord[] = [];
  const waiters = new Set<{
    match: (e: JsonRecord) => boolean;
    resolve: (e: JsonRecord) => void;
  }>();
  ws.addEventListener("message", (message) => {
    if (typeof message.data !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(message.data);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;
    events.push(parsed);
    for (const waiter of waiters) {
      if (waiter.match(parsed)) {
        waiters.delete(waiter);
        waiter.resolve(parsed);
      }
    }
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("Event WebSocket failed")), { once: true });
  });
  return {
    events,
    waitFor: (match, timeoutMs = 30_000) => {
      const existing = events.find(match);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const waiter = { match, resolve };
        waiters.add(waiter);
        setTimeout(() => {
          if (!waiters.delete(waiter)) return;
          reject(new Error(`Timed out after ${timeoutMs}ms waiting for WebSocket event`));
        }, timeoutMs);
      });
    },
    close: () => ws.close(),
  };
};

export const startHarness = async (options: HarnessOptions): Promise<Harness> => {
  const tempRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-e2e-"));
  const dbPath = NodePath.join(tempRoot, "state.sqlite");
  const dataDir = NodePath.join(tempRoot, "data");
  const homeDir = NodePath.join(tempRoot, "home");
  for (const path of [dbPath, dataDir, homeDir]) assertIsolatedPath(path);
  NodeFS.mkdirSync(dataDir, { recursive: true });
  prepareHome(homeDir, options.home);

  const distDir = NodePath.join(WEB_DIR, "dist");
  if (options.web === "dist" && !NodeFS.existsSync(NodePath.join(distDir, "index.html"))) {
    throw new Error("apps/web/dist is missing; run `bun --filter @scuttle/web build` first");
  }
  const bundle = typeof options.web === "object" ? options.web : null;
  const serverMain = bundle?.serverScript ?? options.serverMain ?? SERVER_MAIN;
  const webDistDir = bundle?.webDistDir ?? (options.web === "dist" ? distDir : null);
  const connect = startConnectStub();
  const serverEnv: Record<string, string> = {
    ...inheritedEnv(),
    SCUTTLE_CONNECT_URL: connect.url,
    HOME: homeDir,
    ...(process.platform === "win32" ? { USERPROFILE: homeDir } : {}),
    SCUTTLE_HOST: "127.0.0.1",
    SCUTTLE_PORT: "0",
    SCUTTLE_MAX_ACTIVE_WORKERS: "0",
    SCUTTLE_TEST_RESOURCE_FIXTURE: "1",
    SCUTTLE_DB_PATH: dbPath,
    SCUTTLE_DATA_DIR: dataDir,
    SCUTTLE_SEED_CWD_PROJECT: "0",
    SCUTTLE_TELEMETRY: "0",
    SCUTTLE_EXIT_ON_STDIN_EOF: "1",
    ...(options.startupProbes ? {} : { SCUTTLE_DISABLE_STARTUP_PROBES: "1" }),
    ...(webDistDir === null ? {} : { SCUTTLE_WEB_DIST_DIR: webDistDir }),
    ...(bundle === null ? {} : { SCUTTLE_ASTACK_DIR: bundle.skillsRoot }),
    ...options.env,
  };

  const serverLog = NodePath.join(tempRoot, "server.log");
  const serverLogWriter = Bun.file(serverLog).writer();
  const server = Bun.spawn([process.execPath, serverMain], {
    cwd: tempRoot,
    env: serverEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  pipeToFile(server.stderr, NodePath.join(tempRoot, "server.stderr.log"));
  const stoppers = [() => stopProcess(server)];

  const stopAll = async () => {
    for (const stop of stoppers.toReversed()) await stop();
    await serverLogWriter.end();
    await connect.stop();
  };

  let serverUrl: string;
  let webUrl: string | null = null;
  try {
    serverUrl = await readLinesUntil(
      server.stdout,
      parseReadyLine,
      (line) => serverLogWriter.write(`${line}\n`),
      60_000,
    );
    options.log(`server ${serverMain} ready at ${serverUrl} (db ${dbPath})`);
    await resolveSkillsPrompt(serverUrl);
    if (webDistDir !== null) {
      webUrl = serverUrl;
      await assertServesIndex(serverUrl, webDistDir);
    }
    if (options.web === "vite") {
      const port = freePort();
      const vite = Bun.spawn(
        [
          process.execPath,
          "x",
          "vite",
          "--config",
          writeViteConfig(tempRoot),
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          "--strictPort",
        ],
        {
          cwd: WEB_DIR,
          env: { ...serverEnv, SCUTTLE_SERVER_PROXY_TARGET: serverUrl },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      stoppers.push(viteStopper(vite));
      pipeToFile(vite.stdout, NodePath.join(tempRoot, "vite.log"));
      pipeToFile(vite.stderr, NodePath.join(tempRoot, "vite.stderr.log"));
      webUrl = `http://127.0.0.1:${port}`;
      await waitForHttp(webUrl, 90_000);
      options.log(`vite ready at ${webUrl}`);
    }
  } catch (err) {
    await stopAll();
    throw new Error(
      `${err instanceof Error ? err.message : String(err)} (logs kept in ${tempRoot})`,
    );
  }

  const api = async (method: string, path: string, body?: unknown): Promise<ApiResult> => {
    const res = await fetch(`${serverUrl}${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let parsed: unknown = text;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, body: text.length > 0 ? parsed : null };
  };

  const apiOk = async (method: string, path: string, body?: unknown) => {
    const result = await api(method, path, body);
    if (result.status >= 400) {
      throw new Error(`${method} ${path} -> ${result.status}: ${JSON.stringify(result.body)}`);
    }
    return result.body;
  };

  const streams: EventStream[] = [];
  return {
    tempRoot,
    dbPath,
    dataDir,
    homeDir,
    serverUrl,
    webUrl,
    connectUrl: connect.url,
    api,
    apiOk,
    events: async () => {
      const stream = await connectEvents(serverUrl);
      streams.push(stream);
      return stream;
    },
    sqlite: () => new Database(dbPath, { readonly: true }),
    stop: async () => {
      for (const stream of streams) stream.close();
      await stopAll();
      if (options.keepTemp) {
        options.log(`kept isolated state in ${tempRoot}`);
        return;
      }
      cleanupWorktrees(NodePath.join(homeDir, ".scuttle", "worktrees"));
      cleanupWorktrees(NodePath.join(dataDir, "worktrees"));
      NodeFS.rmSync(tempRoot, { recursive: true, force: true });
    },
  };
};

const cleanupWorktrees = (root: string) => {
  if (!NodeFS.existsSync(root)) return;
  const repos = new Set<string>();
  for (const repoDir of NodeFS.readdirSync(root)) {
    for (const tree of NodeFS.readdirSync(NodePath.join(root, repoDir))) {
      const gitFile = NodePath.join(root, repoDir, tree, ".git");
      if (!NodeFS.existsSync(gitFile) || !NodeFS.statSync(gitFile).isFile()) continue;
      const match = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(
        NodeFS.readFileSync(gitFile, "utf8"),
      );
      if (match?.[1] !== undefined) repos.add(match[1]);
    }
  }
  NodeFS.rmSync(root, { recursive: true, force: true });
  for (const repo of repos) {
    Bun.spawnSync(["git", "-C", repo, "worktree", "prune"], { stdout: "ignore", stderr: "ignore" });
  }
};
