import { afterAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { runCommand } from "../../../src/services/gitForge/processRunner.ts";
import { removeDir } from "../../support/removeDir.ts";

const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-runner-"));

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("runCommand", () => {
  afterAll(() => removeDir(root));

  it("passes extra environment variables to the command", async () => {
    const result = await Effect.runPromise(
      runCommand([process.execPath, "-e", "process.stdout.write(process.env.PROBE)"], {
        env: { PROBE: "seen" },
      }),
    );

    expect(result).toMatchObject({ exitCode: 0, stdout: "seen" });
  });

  it("stops a command that ignores SIGTERM before an interruption completes", async () => {
    const pidFile = NodePath.join(root, "stubborn.pid");
    const script = `
      process.on("SIGTERM", () => {});
      setInterval(() => {}, 1000);
      await Bun.write(${JSON.stringify(pidFile)}, String(process.pid));`;

    const pid = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(runCommand([process.execPath, "-e", script]));
        while (!NodeFS.existsSync(pidFile) || NodeFS.statSync(pidFile).size === 0)
          yield* Effect.sleep("20 millis");
        const started = Number(NodeFS.readFileSync(pidFile, "utf8"));
        yield* Fiber.interrupt(fiber);
        return started;
      }),
    );

    expect(isAlive(pid)).toBe(false);
  });
});
