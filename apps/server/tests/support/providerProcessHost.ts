import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { AgentDelegation, Agent, ThreadDetail } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { writeFakeScript } from "./fakeProvider.ts";
import { signedInFetch } from "./signedIn.ts";
import { waitUntil } from "./wait.ts";

export const FINISH = "FINISH_THIS_TURN";
const READY_PREFIX = "SCUTTLE_SERVER_READY ";
const SERVER_ENTRY = NodePath.join(import.meta.dir, "../../src/main.ts");

export const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Behaves like Claude Code: it starts a tool command, which leaves its process group on POSIX, then
 * works until something ends it. Every start is logged with the earlier processes still running.
 */
const FAKE_CLAUDE = (logPath: string) => `
import * as NodeFS from "node:fs";
if (process.argv.includes("--version")) { console.log("2.1.0 (Claude Code)"); process.exit(0); }
if (process.argv.includes("--no-session-persistence")) process.exit(1); // The model probe.
const LOG = ${JSON.stringify(logPath)};
const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const earlier = NodeFS.existsSync(LOG)
  ? NodeFS.readFileSync(LOG, "utf8").trim().split("\\n").map((line) => JSON.parse(line))
  : [];
const overlap = earlier.flatMap((start) => [start.provider, start.tool]).filter(isAlive);
const reader = process.stdin.iterator?.() ?? process.stdin[Symbol.asyncIterator]();
let input = "";
while (!input.includes("\\n")) {
  const chunk = await reader.next();
  if (chunk.done) process.exit(1);
  input += chunk.value.toString();
}
const finishes = input.includes(${JSON.stringify(FINISH)});
const tool = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
  stdio: ["ignore", "ignore", "ignore"], detached: finishes || process.platform !== "win32", windowsHide: true,
});
tool.unref();
const send = (event) => process.stdout.write(JSON.stringify({ session_id: "fake-session", ...event }) + "\\n");
NodeFS.appendFileSync(LOG, JSON.stringify({ provider: process.pid, tool: tool.pid, overlap }) + "\\n");
send({ type: "system", subtype: "init" });
if (finishes) {
  send({ type: "result", result: "Done." });
  while (!(await reader.next()).done);
  process.exit(0);
}
setInterval(() => {}, 1000);
`;

interface ProviderStart {
  readonly provider: number;
  readonly tool: number;
  /** Processes of earlier turns that were still running when this one started. */
  readonly overlap: ReadonlyArray<number>;
}

const decodeStart = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      provider: Schema.Number,
      tool: Schema.Number,
      overlap: Schema.Array(Schema.Number),
    }),
  ),
);
const decodeReady = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ url: Schema.String, token: Schema.String })),
);
const decodeAgents = Schema.decodeUnknownSync(Schema.Array(Agent));
const decodeDelegation = Schema.decodeUnknownSync(AgentDelegation);
const decodeDetail = Schema.decodeUnknownSync(ThreadDetail);

const isolatedEnv = (root: string): Record<string, string | undefined> => {
  const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith("SCUTTLE_"));
  return {
    ...Object.fromEntries(inherited),
    HOME: root,
    USERPROFILE: root,
    SCUTTLE_HOST: "127.0.0.1",
    SCUTTLE_PORT: "0",
    SCUTTLE_READY_TOKEN: "1",
    SCUTTLE_DATA_DIR: root,
    SCUTTLE_DB_PATH: NodePath.join(root, "state.sqlite"),
    SCUTTLE_SEED_CWD_PROJECT: "0",
    SCUTTLE_TELEMETRY: "0",
    SCUTTLE_GITHUB_ISSUE_SYNC: "off",
    SCUTTLE_DISABLE_STARTUP_PROBES: "1",
  };
};

const readReady = async (stdout: ReadableStream<Uint8Array>) => {
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let output = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`The server exited before it was ready: ${output}`);
    output += decoder.decode(value, { stream: true });
    const line = output.split("\n").find((text) => text.startsWith(READY_PREFIX));
    if (line === undefined || !output.includes("\n", output.indexOf(line))) continue;

    // Keep draining, or a full pipe would block the server.
    void (async () => {
      while (!(await reader.read()).done);
    })();
    return decodeReady(line.slice(READY_PREFIX.length));
  }
};

// Windows locks a folder until the last process working in it, such as a killed server's git, exits.
const tryRemove = (dir: string): boolean => {
  try {
    NodeFS.rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
};

/** A real Scuttle server in its own process, on its own port, state and fake Claude CLI. */
export const makeProviderProcessHost = async () => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-provider-host-")),
  );
  const project = NodePath.join(root, "project");
  NodeFS.mkdirSync(project);
  const logPath = NodePath.join(root, "starts.log");
  const binaryPath = writeFakeScript(root, "fake-claude", FAKE_CLAUDE(logPath));
  const spawnServer = () =>
    Bun.spawn([process.execPath, SERVER_ENTRY], {
      cwd: NodePath.dirname(SERVER_ENTRY),
      env: isolatedEnv(root),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      windowsHide: true,
    });
  let server = spawnServer();
  let ready = await readReady(server.stdout);

  const request = async (path: string, method = "GET", body?: unknown): Promise<unknown> => {
    const response = await signedInFetch({ authToken: ready.token })(`${ready.url}${path}`, {
      method,
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
    return response.status === 204 ? null : response.json();
  };

  const starts = (): ReadonlyArray<ProviderStart> =>
    NodeFS.existsSync(logPath)
      ? NodeFS.readFileSync(logPath, "utf8")
          .split("\n")
          .filter((line) => line.length > 0)
          .map((line) => decodeStart(line))
      : [];

  await request("/api/providers/claude", "PATCH", { binaryPath, enabled: true });
  await request("/api/projects", "POST", { path: project, name: "lifetime" });
  const lead = decodeAgents(await request("/api/agents")).find(
    (agent) => agent.projectPath === project,
  );
  if (lead === undefined) throw new Error("The project has no lead.");
  const threadId = lead.primaryThreadId;

  return {
    root,
    threadId,
    request,
    starts,
    /** Resolves with the log entry of the nth provider start, counted from one. */
    start: async (count: number): Promise<ProviderStart> => {
      await waitUntil(() => starts().length >= count, 20_000);
      return starts()[count - 1]!;
    },
    runningProviders: () => starts().filter(({ provider }) => isAlive(provider)),
    send: (prompt: string, mode?: "steer" | "queue") =>
      request(`/api/threads/${threadId}/turns`, "POST", { prompt, ...(mode ? { mode } : {}) }),
    interrupt: () => request(`/api/threads/${threadId}/interrupt`, "POST"),
    lastTurnStatus: async () =>
      decodeDetail(await request(`/api/threads/${threadId}`)).turns.at(-1)?.status,
    delegate: async () =>
      decodeDelegation(
        await request(`/api/agents/${lead.id}/delegations`, "POST", {
          role: "small",
          kind: "task",
          title: "Worker",
          brief: "Work until stopped",
          runtime: "local",
        }),
      ),
    serverPid: () => server.pid,
    killServer: async () => {
      server.kill("SIGKILL");
      await server.exited;
    },
    startServer: async () => {
      server = spawnServer();
      ready = await readReady(server.stdout);
    },
    recordedProcesses: () => {
      using db = new Database(NodePath.join(root, "state.sqlite"), { readonly: true });
      return db.query("SELECT pid FROM provider_processes").all().length;
    },
    dispose: async () => {
      server.kill("SIGKILL");
      await server.exited;
      const pids = starts().flatMap(({ provider, tool }) => [provider, tool]);
      for (const pid of pids.filter(isAlive)) process.kill(pid, "SIGKILL");
      await waitUntil(() => !pids.some(isAlive), 10_000);
      await waitUntil(() => tryRemove(root), 15_000);
    },
  };
};

export type ProviderProcessHost = Awaited<ReturnType<typeof makeProviderProcessHost>>;
