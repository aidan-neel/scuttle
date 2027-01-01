import { join } from "node:path";
import type { ProofCheck } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { stripAnsi } from "../../devServers/devServerOutput.ts";
import { spawnShell, terminateProcess } from "../../devServers/devServerProcess.ts";
import { redactSecrets } from "../reviewDetectors.ts";
import type { PlannedCheck } from "./proofCommands.ts";

const TIMEOUT_MS: Readonly<Record<ProofCheck["kind"], number>> = {
  typecheck: 10 * 60_000,
  lint: 10 * 60_000,
  test: 20 * 60_000,
};
const KEPT_OUTPUT = 64 * 1024;
const EXCERPT_CHARS = 8_000;
const KILL_GRACE_MS = 3_000;

export type CheckResult = Pick<ProofCheck, "status" | "exitCode" | "durationMs" | "excerpt">;
export type ProofRunner = (root: string, check: PlannedCheck) => Effect.Effect<CheckResult>;

/** Scuttle's own settings would make a project's tests behave differently than in a terminal. */
const checkEnvironment = () => {
  const { NODE_ENV: _mode, PORT: _port, ...inherited } = process.env;
  const own = Object.entries(inherited).filter(([name]) => !name.startsWith("SCUTTLE_"));
  return { ...Object.fromEntries(own), CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" };
};

const excerptOf = (output: string): string => {
  const text = redactSecrets(stripAnsi(output)).trim();
  return text.slice(-EXCERPT_CHARS);
};

export const runProofCheck: ProofRunner = (root, check) =>
  Effect.callback<CheckResult>((resume) => {
    const started = Date.now();
    let output = "";
    let stop = () => Promise.resolve();
    const settle = (status: CheckResult["status"], exitCode?: number) =>
      resume(
        Effect.succeed({
          status,
          ...(exitCode === undefined ? {} : { exitCode }),
          durationMs: Date.now() - started,
          excerpt: excerptOf(output),
        }),
      );
    const run = async () => {
      const proc = await spawnShell({
        command: check.command,
        cwd: join(root, check.directory),
        env: checkEnvironment(),
        onData: (_stream, text) => {
          output = (output + text).slice(-KEPT_OUTPUT);
        },
        onClosed: () => {},
      });
      stop = () => terminateProcess(proc, KILL_GRACE_MS);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        void stop();
      }, TIMEOUT_MS[check.kind]);
      const { exitCode } = await proc.exited;
      await Promise.race([proc.outputClosed, Bun.sleep(KILL_GRACE_MS)]);
      clearTimeout(timer);
      if (timedOut) return settle("timed-out");
      settle(exitCode === 0 ? "passed" : "failed", exitCode ?? 1);
    };
    run().catch((error: unknown) => {
      output += error instanceof Error ? error.message : String(error);
      settle("failed", 127);
    });
    return Effect.promise(() => stop());
  });
