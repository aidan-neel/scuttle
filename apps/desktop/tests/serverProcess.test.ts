import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  buildLocalServerEnv,
  SERVER_READY_PREFIX,
  spawnManagedScuttleServer,
} from "../src/bun/serverProcess.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const writeServerScript = (body: string, prelude = ""): string => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-server-process-"));
  tempDirs.push(dir);
  const script = NodePath.join(dir, "server.ts");
  NodeFS.writeFileSync(
    script,
    `${prelude}
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ pid: process.pid }) });
process.stdout.write(${JSON.stringify(SERVER_READY_PREFIX)} + JSON.stringify({ host: "127.0.0.1", port: server.port, url: "http://127.0.0.1:" + server.port }) + "\\n");
${body}`,
  );

  return script;
};

const serverPid = async (url: string): Promise<number> => {
  const body: unknown = await (await fetch(`${url}/api/health`)).json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("pid" in body) ||
    typeof body.pid !== "number"
  ) {
    throw new Error(`The test server at ${url} did not report its pid.`);
  }

  return body.pid;
};

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("spawnManagedScuttleServer stop", () => {
  it("escalates to SIGKILL when the server ignores stdin EOF and SIGTERM", async () => {
    const script = writeServerScript(
      `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`,
    );
    const server = await spawnManagedScuttleServer({
      cmd: [process.execPath, script],
      label: "stubborn server",
      stopTimeoutMs: 100,
      stopSignalGraceMs: 100,
    });
    const pid = await serverPid(server.url);
    const started = performance.now();

    await server.stop();

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(isAlive(pid)).toBe(false);
  });

  it("skips the graceful wait when the server is known to be hung", async () => {
    const script = writeServerScript(
      `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`,
    );
    const server = await spawnManagedScuttleServer({
      cmd: [process.execPath, script],
      label: "hung server",
      stopSignalGraceMs: 100,
    });
    const pid = await serverPid(server.url);
    const started = performance.now();

    await server.stop({ hung: true });

    expect(performance.now() - started).toBeLessThan(1_500);
    expect(isAlive(pid)).toBe(false);
  });

  it("signals the server itself when its launcher does not pass signals on", async () => {
    const script = writeServerScript(
      `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`,
      `process.stdout.write("SCUTTLE_SERVER_PID " + process.pid + "\\n");`,
    );
    const signals: string[] = [];
    const server = await spawnManagedScuttleServer({
      cmd: ["bash", "-c", '"$0" "$1"; :', process.execPath, script],
      label: "server behind a launcher",
      stopTimeoutMs: 100,
      stopSignalGraceMs: 200,
      signalServerPid: async (pid, signal) => {
        signals.push(signal);
        process.kill(pid, signal);
      },
    });
    const pid = await serverPid(server.url);

    await server.stop();

    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(isAlive(pid)).toBe(false);
  });

  it("shares one shutdown between concurrent stop calls", async () => {
    const script = writeServerScript(
      `process.stdin.resume(); process.stdin.on("end", () => setTimeout(() => process.exit(0), 150));`,
    );
    const server = await spawnManagedScuttleServer({
      cmd: [process.execPath, script],
      label: "slow stop",
    });
    const pid = await serverPid(server.url);
    const first = server.stop();
    const second = server.stop();

    await second;

    expect(isAlive(pid)).toBe(false);
    await first;
  });
});

describe("buildLocalServerEnv", () => {
  it.skipIf(process.platform === "win32")(
    "adds the user's tool directories to a stripped GUI PATH",
    () => {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-server-env-"));
      tempDirs.push(home);
      const claudeDir = NodePath.join(home, ".claude", "local");
      NodeFS.mkdirSync(claudeDir, { recursive: true });

      const env = buildLocalServerEnv({
        baseEnv: { HOME: home, PATH: "/usr/bin:/bin" },
        dbPath: NodePath.join(home, "state.sqlite"),
        preferredPort: 0,
      });
      const entries = env.PATH?.split(":") ?? [];

      expect(entries.slice(0, 2)).toEqual(["/usr/bin", "/bin"]);
      expect(entries).toContain(claudeDir);
    },
  );
});
