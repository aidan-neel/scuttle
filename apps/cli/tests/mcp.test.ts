import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  botsMcpPaths,
  ensureBotsMcpToken,
  readBotsMcpToken,
  writeBotsMcpDiscovery,
} from "@scuttle/server/botsMcp";

import { runCli } from "../src/cli.ts";
import { candidateDataDirs, resolveMcpDataDir } from "../src/mcpDiscovery.ts";
import { type Harness, json, makeHarness } from "./harness.ts";

const DEAD_PID = 999_001;

const deadPidKill = (pid: number) => {
  if (pid === DEAD_PID) throw Object.assign(new Error("no such process"), { code: "ESRCH" });
};

const startedScuttle = (dataDir: string, url: string, pid: number, writtenAt: string) => {
  ensureBotsMcpToken(dataDir);
  writeBotsMcpDiscovery(dataDir, { url, pid, now: new Date(writtenAt) });

  return readBotsMcpToken(botsMcpPaths(dataDir).tokenPath);
};

const desktopDevDir = (h: Harness) => join(h.home, ".local", "share", "dev.scuttle.app.dev");

const linesOf = (text: string): unknown[] =>
  text
    .split("\n")
    .filter((line) => line.trim().startsWith('{"jsonrpc"'))
    .map((line) => JSON.parse(line));

async function* stdinLines(...messages: unknown[]) {
  for (const message of messages) yield `${JSON.stringify(message)}\n`;
}

const INITIALIZE = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };

describe("scuttle mcp discovery", () => {
  test("looks in SCUTTLE_HOME, the desktop Stable and Dev folders, and the WSL folders", () => {
    const h = makeHarness(() => json(200));
    const dirs = candidateDataDirs(h.deps);

    expect(dirs).toContain(join(h.home, ".scuttle"));
    expect(dirs).toContain(join(h.home, ".local", "share", "dev.scuttle.app"));
    expect(dirs).toContain(desktopDevDir(h));
    expect(dirs).toContain(join(h.home, ".local", "share", "scuttle-dev"));
    expect(dirs).toContain(join(h.deps.cwd, ".scuttle"));
  });

  test("uses macOS Application Support and Windows LOCALAPPDATA for the desktop app", () => {
    const mac = makeHarness(() => json(200), { platform: "darwin" });
    const win = makeHarness(() => json(200), {
      platform: "win32",
      env: { LOCALAPPDATA: "C:/Users/ada/AppData/Local" },
    });

    expect(candidateDataDirs(mac.deps)).toContain(
      join(mac.home, "Library", "Application Support", "dev.scuttle.app"),
    );
    expect(candidateDataDirs(win.deps)).toContain(
      join("C:/Users/ada/AppData/Local", "dev.scuttle.app.dev"),
    );
  });

  test("picks the newest running Scuttle and skips one whose process is gone", () => {
    const h = makeHarness(() => json(200), { kill: deadPidKill });
    const home = join(h.home, ".scuttle");

    startedScuttle(home, "http://127.0.0.1:4310/mcp/bots", 4100, "2026-12-06T10:00:00.000Z");
    startedScuttle(
      desktopDevDir(h),
      "http://127.0.0.1:4312/mcp/bots",
      4200,
      "2026-12-06T11:00:00.000Z",
    );
    startedScuttle(
      join(h.home, ".local", "share", "dev.scuttle.app"),
      "http://127.0.0.1:4999/mcp/bots",
      DEAD_PID,
      "2026-12-06T12:00:00.000Z",
    );

    expect(resolveMcpDataDir(h.deps, undefined)).toMatchObject({
      dataDir: desktopDevDir(h),
      discovery: { url: "http://127.0.0.1:4312/mcp/bots", pid: 4200 },
    });
  });

  test("honors --data-dir, then SCUTTLE_DATA_DIR, then the folder of SCUTTLE_DB_PATH", () => {
    const h = makeHarness(() => json(200));
    const flagDir = join(h.home, "flag");
    const envDir = join(h.home, "env");
    const dbDir = join(h.home, "db");

    startedScuttle(
      join(h.home, ".scuttle"),
      "http://127.0.0.1:1/mcp/bots",
      1,
      "2026-12-06T12:00:00.000Z",
    );
    startedScuttle(flagDir, "http://127.0.0.1:2/mcp/bots", 2, "2026-12-06T10:00:00.000Z");
    startedScuttle(envDir, "http://127.0.0.1:3/mcp/bots", 3, "2026-12-06T10:00:00.000Z");
    startedScuttle(dbDir, "http://127.0.0.1:4/mcp/bots", 4, "2026-12-06T10:00:00.000Z");
    h.deps.env = { SCUTTLE_DATA_DIR: envDir, SCUTTLE_DB_PATH: join(dbDir, "state.sqlite") };

    expect(resolveMcpDataDir(h.deps, flagDir)?.discovery?.pid).toBe(2);
    expect(resolveMcpDataDir(h.deps, undefined)?.discovery?.pid).toBe(3);

    h.deps.env = { SCUTTLE_DB_PATH: join(dbDir, "state.sqlite") };

    expect(resolveMcpDataDir(h.deps, undefined)?.discovery?.pid).toBe(4);
  });

  test("reports a malformed discovery file in an explicit data dir and how to fix it", async () => {
    const h = makeHarness(() => json(200));
    const dataDir = join(h.home, "broken");

    startedScuttle(dataDir, "http://127.0.0.1:4310/mcp/bots", 4100, "2026-12-06T10:00:00.000Z");
    writeFileSync(botsMcpPaths(dataDir).discoveryPath, "{not json");

    expect(await runCli(["mcp", "config", "--data-dir", dataDir], h.deps)).toBe(1);
    expect(h.err()).toContain("is not a valid Scuttle discovery file");
    expect(h.err()).toContain("Restart Scuttle");
  });
});

describe("scuttle mcp config and rotate-token", () => {
  test("prints the stdio configs and an HTTP config with the live endpoint and token", async () => {
    const h = makeHarness(() => json(200));
    const token = startedScuttle(
      join(h.home, ".scuttle"),
      "http://127.0.0.1:4310/mcp/bots",
      4100,
      "2026-12-06T10:00:00.000Z",
    );

    expect(await runCli(["mcp", "config"], h.deps)).toBe(0);
    expect(h.out()).toContain('"command": "scuttle"');
    expect(h.out()).toContain("claude mcp add scuttleheads -- scuttle mcp");
    expect(h.out()).toContain("[mcp_servers.scuttleheads]");
    expect(h.out()).toContain('"url": "http://127.0.0.1:4310/mcp/bots"');
    expect(h.out()).toContain(`"Authorization": "Bearer ${token}"`);
  });

  test("says Scuttle is not running when no data dir has started it", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["mcp", "config"], h.deps)).toBe(1);
    expect(h.err()).toContain("Scuttle is not running");
  });

  test("rotate-token replaces the token without printing it", async () => {
    const h = makeHarness(() => json(200));
    const dataDir = join(h.home, ".scuttle");
    const before = startedScuttle(
      dataDir,
      "http://127.0.0.1:4310/mcp/bots",
      4100,
      "2026-12-06T10:00:00.000Z",
    );

    expect(await runCli(["mcp", "rotate-token"], h.deps)).toBe(0);

    const after = readBotsMcpToken(botsMcpPaths(dataDir).tokenPath);

    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    expect(h.out()).toContain("Rotated the Scuttleheads token");
    expect(h.out()).not.toContain(after ?? "unreachable");
    expect(readFileSync(botsMcpPaths(dataDir).tokenPath, "utf8").trim()).toBe(after ?? "");
  });

  test("rejects an unknown subcommand with usage", async () => {
    const h = makeHarness(() => json(200));

    expect(await runCli(["mcp", "bogus"], h.deps)).toBe(2);
    expect(h.err()).toContain("Usage: scuttle mcp");
  });
});

describe("scuttle mcp stdio bridge", () => {
  test("forwards each JSON-RPC line to the discovered endpoint with the Bearer token", async () => {
    const reply = { jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26" } };
    const h = makeHarness((call) => (call.method === "POST" ? json(200, reply) : json(204)));
    const token = startedScuttle(
      join(h.home, ".scuttle"),
      "http://127.0.0.1:4310/mcp/bots",
      4100,
      "2026-12-06T10:00:00.000Z",
    );

    h.deps.stdin = stdinLines(INITIALIZE);

    expect(await runCli(["mcp"], h.deps)).toBe(0);
    expect(h.calls[0]).toMatchObject({
      method: "POST",
      url: "http://127.0.0.1:4310/mcp/bots",
      authorization: `Bearer ${token}`,
      body: INITIALIZE,
    });
    expect(linesOf(h.out())).toEqual([reply]);
    expect(h.err()).toBe("");
  });

  test("answers with a fix-it error while Scuttle is not running", async () => {
    const h = makeHarness(() => json(200));

    h.deps.stdin = stdinLines(INITIALIZE);

    expect(await runCli(["mcp"], h.deps)).toBe(0);
    expect(h.calls).toEqual([]);
    expect(h.err()).toContain("Scuttle is not running");
    expect(linesOf(h.out())).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: expect.stringContaining("run `scuttle serve`") },
      },
    ]);
  });

  test("explains a refused token instead of a bare HTTP 401", async () => {
    const h = makeHarness(() => json(401));

    startedScuttle(
      join(h.home, ".scuttle"),
      "http://127.0.0.1:4310/mcp/bots",
      4100,
      "2026-12-06T10:00:00.000Z",
    );
    h.deps.stdin = stdinLines(INITIALIZE);

    expect(await runCli(["mcp"], h.deps)).toBe(0);
    expect(linesOf(h.out())).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: expect.stringContaining("refused the Scuttleheads token") },
      },
    ]);
  });
});
