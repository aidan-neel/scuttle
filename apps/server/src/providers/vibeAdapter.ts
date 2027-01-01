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
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { ABORTED_RUN_WAIT_MS } from "./processTermination.ts";
import { superviseProvider } from "./providerTree.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import {
  detectVibeAuth,
  fetchMistralModels,
  mergeVibeModels,
  resolveVibeHome,
} from "./vibeAuth.ts";
import { vibeStream } from "./vibeStream.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";
import { trackWorker } from "./workerProcesses.ts";

const spec = getBuiltInProviderSpec("mistral-vibe");

const probe: ProbeableAdapter["probe"] = (config, options) =>
  Effect.promise(async (): Promise<ProviderSnapshot> => {
    const { base, buildRuntime, unavailable } = startProbe("mistral-vibe", config, spec, options);
    if (!config.enabled) return { ...base, status: "disabled" };

    const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
    if (!resolvedPath) return unavailable("Mistral Vibe CLI not found on PATH.");
    const built = buildRuntime();
    if (!built.ok) return unavailable(built.message, resolvedPath);

    const { runtime } = built;
    const launch = tokenizeLaunchArgs(config.launchArgs);
    const run = (...args: string[]) => runCliProbe(resolvedPath, [...launch, ...args], runtime.env);
    const version = await run("--version");
    let versionOutput = version.ok ? version.stdout || version.stderr : "";
    if (!version.ok) {
      const help = await run("--help");
      if (!help.ok) {
        return unavailable(
          safeErrorLine(version.stderr || help.stderr) || "Failed to execute Mistral Vibe CLI.",
          resolvedPath,
        );
      }
      versionOutput = help.stdout || help.stderr;
    }

    const installed = {
      ...base,
      resolvedPath,
      ...omitUndefined({ version: parseVersionNumber(versionOutput) }),
    };
    const auth = detectVibeAuth({
      env: runtime.env,
      vibeHome: resolveVibeHome(runtime.env, runtime.effectiveHomePath),
    });
    if (!auth.signedIn) {
      return {
        ...installed,
        status: "unauthenticated",
        message: "Run `vibe --setup` to sign in or save a Mistral API key.",
      };
    }

    const discovered = auth.apiKey ? await fetchMistralModels(auth.apiKey) : [];

    return {
      ...installed,
      status: "ready",
      models: mergeVibeModels(spec.fallbackModels, discovered),
    };
  });

export const shouldAutoApproveVibe = ({
  runtimeMode,
  interactionMode,
}: Pick<HarnessTurnInput, "runtimeMode" | "interactionMode">): boolean =>
  interactionMode !== "plan" && (runtimeMode === "auto" || runtimeMode === "full-access");

const readOutput = async (
  stdout: ReadableStream<Uint8Array>,
  stream: ReturnType<typeof vibeStream>,
) => {
  let pending = "";
  const decoder = new TextDecoder();
  for await (const bytes of stdout) {
    pending += decoder.decode(bytes, { stream: true });
    let end = pending.indexOf("\n");
    while (end !== -1) {
      stream.line(pending.slice(0, end + 1));
      pending = pending.slice(end + 1);
      end = pending.indexOf("\n");
    }
  }
  pending += decoder.decode();
  if (pending) stream.line(pending);
};

const runTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) throw new Error(spec.setupHint);
  const { env } = buildProviderRuntime("mistral-vibe", input.config, input.dataDir);
  const attachments = input.resolvedAttachments?.map((item) => "Attached file: " + item.path) ?? [];
  const prompt = [input.prompt, ...attachments].join("\n\n");
  const launch = tokenizeLaunchArgs(input.config.launchArgs);
  const stream = vibeStream(input);
  if (input.signal.aborted) return stream.finish();

  const args = [...launch, "-p", prompt, "--output", "streaming", "--model", input.model];
  if (shouldAutoApproveVibe(input)) args.push("--auto-approve");
  if (input.providerSessionId) args.push("--resume", input.providerSessionId);

  const target = resolveSpawnTarget(executable, args);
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
    const [, stderr, code] = await Promise.all([
      readOutput(proc.stdout, stream),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const result = stream.finish();
    if (result.interrupted || code === 0) return result;

    throw new Error(safeErrorLine(stderr) || `Mistral Vibe exited with code ${code}`);
  } finally {
    input.signal.removeEventListener("abort", stop);
    if (proc.exitCode === null && proc.signalCode === null) stop();
    if (input.threadRole === "worker") {
      await Promise.race([tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
    }
  }
};

export const vibeAdapter: ProbeableAdapter = { kind: "mistral-vibe", probe, runTurn };
