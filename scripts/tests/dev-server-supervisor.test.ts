import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  initialProbeState,
  judge,
  restartDelayMs,
  superviseDevServer,
} from "../dev-server-supervisor.ts";

const up = { exited: false, healthy: true } as const;
const down = { exited: false, healthy: false } as const;

describe("restartDelayMs", () => {
  it("doubles from half a second up to a 30 second cap", () => {
    expect([0, 1, 2, 5, 6, 40].map(restartDelayMs)).toEqual([
      500, 1_000, 2_000, 16_000, 30_000, 30_000,
    ]);
  });
});

describe("judge", () => {
  it("restarts as soon as the process exits", () => {
    expect(judge(initialProbeState(0), { exited: true }, 1).kind).toBe("restart");
  });

  it("restarts a server that was healthy and then fails three probes in a row", () => {
    let verdict = judge(initialProbeState(0), up, 1_000);
    for (const now of [2_000, 3_000]) {
      if (verdict.kind !== "keep") throw new Error("restarted too early");
      verdict = judge(verdict.state, down, now);
    }
    if (verdict.kind !== "keep") throw new Error("restarted too early");

    expect(judge(verdict.state, down, 4_000).kind).toBe("restart");
  });

  it("gives a starting server a grace period before judging it", () => {
    let state = initialProbeState(0);
    for (const now of [2_000, 4_000, 6_000, 8_000]) {
      const verdict = judge(state, down, now);
      if (verdict.kind !== "keep") throw new Error(`restarted during startup at ${now}`);
      state = verdict.state;
    }

    expect(judge(state, down, 31_000).kind).toBe("restart");
  });

  it("resets the backoff once the server has stayed healthy for a minute", () => {
    const first = judge(initialProbeState(0), up, 1_000);
    if (first.kind !== "keep") throw new Error("unexpected restart");

    expect(first.resetBackoff).toBe(false);
    expect(judge(first.state, up, 61_000)).toMatchObject({ kind: "keep", resetBackoff: true });
  });
});

describe("superviseDevServer", () => {
  it("starts the server again after it exits, and stops for good when asked", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-dev-supervisor-"));
    const starts = NodePath.join(dir, "starts");
    const server = superviseDevServer({
      command: [
        process.execPath,
        "-e",
        'require("node:fs").appendFileSync("starts", "start\\n"); process.exit(1)',
      ],
      cwd: dir,
      healthUrl: "http://127.0.0.1:9/api/health",
    });

    try {
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline && NodeFS.readFileSync(starts, { flag: "a+" }).length < 12) {
        await Bun.sleep(100);
      }
      server.stop();
      const counted = NodeFS.readFileSync(starts, "utf8").split("\n").filter(Boolean).length;
      await Bun.sleep(3_000);

      expect(counted).toBeGreaterThanOrEqual(2);
      expect(NodeFS.readFileSync(starts, "utf8").split("\n").filter(Boolean).length).toBe(counted);
    } finally {
      server.stop();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

it("restarts once for a burst of source edits and releases the watcher on stop", async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-dev-watch-"));
  const source = NodePath.join(dir, "src");
  NodeFS.mkdirSync(source);
  const starts = NodePath.join(dir, "starts");
  const count = () => NodeFS.readFileSync(starts, { flag: "a+" }).length;
  const server = superviseDevServer({
    command: [
      process.execPath,
      "-e",
      'require("node:fs").appendFileSync("starts", "x"); setInterval(() => {}, 1000)',
    ],
    cwd: dir,
    watchDirs: [source],
    healthUrl: "http://127.0.0.1:9/api/health",
  });
  try {
    const deadline = Date.now() + 7000;
    while (count() < 1 && Date.now() < deadline) await Bun.sleep(50);
    expect(count()).toBe(1);
    for (const value of ["one", "two", "three"])
      NodeFS.writeFileSync(NodePath.join(source, "file.ts"), value);
    while (count() < 2 && Date.now() < deadline) await Bun.sleep(50);
    await Bun.sleep(350);
    expect(count()).toBe(2);
    server.stop();
    NodeFS.writeFileSync(NodePath.join(source, "file.ts"), "done");
    await Bun.sleep(350);
    expect(count()).toBe(2);
  } finally {
    server.stop();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}, 10000);
