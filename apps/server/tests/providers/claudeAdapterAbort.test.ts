import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";
import { isAlive } from "../support/providerProcessHost.ts";
import { removeDir } from "../support/removeDir.ts";
import { waitUntil } from "../support/wait.ts";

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
    const readyPath = NodePath.join(dir, "ready.txt");
    const scriptPath = writeFakeScript(
      dir,
      "fake-claude-stubborn",
      `import * as NodeFS from "node:fs";
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
NodeFS.writeFileSync(${JSON.stringify(readyPath)}, "ready");`,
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

    while (!NodeFS.existsSync(readyPath)) await Bun.sleep(10);
    controller.abort();
    const result = await turnPromise;
    expect(result.interrupted).toBe(true);
  });

  it("settles an aborted turn and ends a grandchild that holds the CLI's stdout and stderr", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-claude-orphan-"));
    tempDirs.push(dir);
    const pidPath = NodePath.join(dir, "grandchild.pid");
    const scriptPath = writeFakeScript(
      dir,
      "fake-claude-orphan",
      `import * as NodeFS from "node:fs";
const child = Bun.spawn(["sleep", "30"], { stdout: "inherit", stderr: "inherit" });
NodeFS.writeFileSync(${JSON.stringify(pidPath)}, String(child.pid));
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

    while (!NodeFS.existsSync(pidPath)) await Bun.sleep(10);
    const grandchild = Number(NodeFS.readFileSync(pidPath, "utf8"));
    controller.abort();
    const result = await turnPromise;

    expect(result.interrupted).toBe(true);
    await waitUntil(() => !isAlive(grandchild));
  });
});
