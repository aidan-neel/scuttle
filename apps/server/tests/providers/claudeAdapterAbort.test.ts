import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { removeDir } from "../support/removeDir.ts";

const readPids = async (path: string): Promise<ReadonlyArray<number>> => {
  for (;;) {
    const pids = NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8") : "";
    if (pids !== "") return pids.split(" ").map(Number);
    await Bun.sleep(10);
  }
};

// On Windows the fake runs behind a .cmd launcher, so killing the launcher leaves it running.
const killIfAlive = (pid: number) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // It already exited.
  }
};

describe("claudeAdapter abort", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      removeDir(dir);
    }
  });

  it("force-kills a Claude CLI that ignores SIGTERM so an aborted turn still settles", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-sigterm-"));
    tempDirs.push(dir);
    const pidPath = NodePath.join(dir, "claude.pid");
    const scriptPath = writeFakeScript(
      dir,
      "fake-claude-stubborn",
      `import * as NodeFS from "node:fs";
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
NodeFS.writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));`,
    );

    const controller = new AbortController();
    const turnPromise = claudeAdapter.runTurn({
      config: makeClaudeConfig(scriptPath),
      cwd: dir,
      prompt: "Ignore SIGTERM",
      model: "claude-sonnet-4-6",
      runtimeMode: "auto",
      interactionMode: "default",
      signal: controller.signal,
      emit: () => {},
    });

    const pids = await readPids(pidPath);
    try {
      controller.abort();
      const result = await turnPromise;
      expect(result.interrupted).toBe(true);
    } finally {
      pids.forEach(killIfAlive);
    }
  });

  it("settles an aborted turn even when a grandchild still holds the CLI's stdout and stderr", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-orphan-"));
    tempDirs.push(dir);
    const pidPath = NodePath.join(dir, "orphan.pids");
    const scriptPath = writeFakeScript(
      dir,
      "fake-claude-orphan",
      `import * as NodeFS from "node:fs";
const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 30_000)"], { stdout: "inherit", stderr: "inherit" });
NodeFS.writeFileSync(${JSON.stringify(pidPath)}, [child.pid, process.pid].join(" "));
setInterval(() => {}, 1000);`,
    );

    const controller = new AbortController();
    const turnPromise = claudeAdapter.runTurn({
      config: makeClaudeConfig(scriptPath),
      cwd: dir,
      prompt: "Leave an orphan",
      model: "claude-sonnet-4-6",
      runtimeMode: "auto",
      interactionMode: "default",
      signal: controller.signal,
      emit: () => {},
    });

    const pids = await readPids(pidPath);
    try {
      controller.abort();
      const result = await turnPromise;
      expect(result.interrupted).toBe(true);
    } finally {
      pids.forEach(killIfAlive);
    }
  });
});
