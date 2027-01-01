import type { ProviderSnapshot } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import {
  buildProviderRuntime,
  type ProbeableAdapter,
  runCliProbe,
  startProbe,
} from "./adapterSupport.ts";
import {
  cursorAlias,
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { cursorModels } from "./cursorModels.ts";
import { cursorStream } from "./cursorStream.ts";
import { probeGrok, runGrokTurn } from "./grokAcp.ts";
import { safeErrorLine, stripAnsi } from "./loginOutput.ts";
import { ABORTED_RUN_WAIT_MS } from "./processTermination.ts";
import { superviseProvider } from "./providerTree.ts";
import { readLines } from "./stdioJsonRpc.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";
import { trackWorker } from "./workerProcesses.ts";

const spec = getBuiltInProviderSpec("cursor");

const isLegacy = (binary: string, version: string) =>
  !!cursorAlias(binary) && !/\bgrok\b/i.test(version);

const hasCursorLogin = (output: Awaited<ReturnType<typeof runCliProbe>>) => {
  const status = stripAnsi(output.stdout + "\n" + output.stderr);
  return (
    output.ok &&
    !/\bnot (logged in|signed in|authenticated)\b/i.test(status) &&
    /\b(logged in|signed in|authenticated)\b/i.test(status)
  );
};

export const makeCursorAdapter = (request: typeof fetch): ProbeableAdapter => ({
  kind: "cursor",
  runTurn,
  probe: (config, options) =>
    Effect.promise(async (): Promise<ProviderSnapshot> => {
      const { base, buildRuntime, unavailable } = startProbe("cursor", config, spec, options);
      if (!config.enabled) return { ...base, status: "disabled" };

      const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
      if (!resolvedPath) return unavailable("Grok Build CLI not found on PATH.");
      const built = buildRuntime();
      if (!built.ok) return unavailable(built.message, resolvedPath);

      const { env } = built.runtime;
      const launch = tokenizeLaunchArgs(config.launchArgs);
      const run = (...args: string[]) => runCliProbe(resolvedPath, [...launch, ...args], env);
      const version = await run("--version");
      if (!version.ok)
        return unavailable(
          safeErrorLine(version.stderr) || "Failed to execute Grok Build.",
          resolvedPath,
        );

      const versionText = version.stdout || version.stderr;
      const installed = {
        ...base,
        resolvedPath,
        ...omitUndefined({ version: parseVersionNumber(versionText) }),
      };
      if (!isLegacy(resolvedPath, versionText))
        return probeGrok(resolvedPath, env, installed, request);

      if (!hasCursorLogin(await run("status"))) {
        return {
          ...installed,
          status: "unauthenticated",
          message: `Run \`${cursorAlias(resolvedPath)} login\` to sign in.`,
        };
      }
      const cli = await run("models");
      return { ...installed, status: "ready", models: cursorModels(cli.ok ? cli.stdout : "") };
    }),
});

const legacyTurnArgs = (input: HarnessTurnInput) => {
  const files = input.resolvedAttachments?.map((item) => "Attached file: " + item.path) ?? [];
  const prompt = [input.prompt, ...files].join("\n\n");
  const auto =
    input.interactionMode !== "plan" &&
    (input.runtimeMode === "auto" || input.runtimeMode === "full-access");
  return [
    ...tokenizeLaunchArgs(input.config.launchArgs),
    "-p",
    "--output-format",
    "stream-json",
    "--model",
    input.model,
    ...(input.providerSessionId ? ["--resume", input.providerSessionId] : []),
    ...(auto ? ["--force"] : []),
    "--",
    prompt,
  ];
};

const runTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const stream = cursorStream(input);
  if (input.signal.aborted) return stream.finish();
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) throw new Error(spec.setupHint);

  const { env } = buildProviderRuntime("cursor", input.config, input.dataDir);
  if (!cursorAlias(executable)) return runGrokTurn(input, executable, env);
  const version = await runCliProbe(
    executable,
    [...tokenizeLaunchArgs(input.config.launchArgs), "--version"],
    env,
  );
  if (input.signal.aborted) return stream.finish();
  if (!version.ok) throw new Error(safeErrorLine(version.stderr) || spec.setupHint);
  if (!isLegacy(executable, version.stdout || version.stderr))
    return runGrokTurn(input, executable, env);

  const target = resolveSpawnTarget(executable, legacyTurnArgs(input));
  const proc = Bun.spawn([target.command, ...target.args], {
    env: { ...env, ...input.extraEnv },
    cwd: input.cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  const tree = superviseProvider(proc, { killTreeOnExit: input.threadRole === "worker" });
  input.onProviderStarted?.(tree);
  trackWorker(proc, input.extraEnv?.SCUTTLE_DELEGATION_ID);

  const stop = () => void tree.stop();
  input.signal.addEventListener("abort", stop, { once: true });

  try {
    const [tail, stderr, code] = await Promise.all([
      readLines(proc.stdout.getReader(), stream.line, "raw"),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (tail) stream.line(tail);
    const result = stream.finish();
    if (result.interrupted || code === 0) return result;

    throw new Error(safeErrorLine(stderr) || "Grok Build exited with code " + code);
  } finally {
    input.signal.removeEventListener("abort", stop);
    if (proc.exitCode === null && proc.signalCode === null) stop();
    if (input.threadRole === "worker") {
      await Promise.race([tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
    }
  }
};

export const cursorAdapter = makeCursorAdapter(fetch);
