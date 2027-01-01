import * as os from "node:os";
import * as path from "node:path";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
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
import { cursorModels, fetchGrokModels } from "./cursorModels.ts";
import { cursorStream } from "./cursorStream.ts";
import { safeErrorLine, stripAnsi } from "./loginOutput.ts";
import { ABORTED_RUN_WAIT_MS } from "./processTermination.ts";
import { superviseProvider } from "./providerTree.ts";
import { readLines } from "./stdioJsonRpc.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";
import { trackWorker } from "./workerProcesses.ts";

const spec = getBuiltInProviderSpec("cursor");
const decodeAuth = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const hasGrokLogin = async (env: Record<string, string>) => {
  const home = env.GROK_HOME || path.join(env.HOME || env.USERPROFILE || os.homedir(), ".grok");
  const file = Bun.file(path.join(home, "auth.json"));
  if (!file.size || file.size > 1024 * 1024) return false;

  const auth = decodeAuth(await file.text().catch(() => ""));
  if (auth._tag === "None") return false;

  return ["access_token", "accessToken", "refresh_token", "refreshToken", "token"].some((name) => {
    const value = auth.value[name];
    return typeof value === "string" && value.trim().length > 0;
  });
};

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
      const legacy = isLegacy(resolvedPath, versionText);
      const key = legacy ? undefined : env.XAI_API_KEY?.trim();
      const signedIn = legacy
        ? hasCursorLogin(await run("status"))
        : key || (await hasGrokLogin(env));
      if (!signedIn) {
        const binary = cursorAlias(resolvedPath) ?? "grok";
        return {
          ...installed,
          status: "unauthenticated",
          message: `Run \`${binary} login\` to sign in.`,
        };
      }

      const [cli, api] = await Promise.all([
        run("models"),
        key ? fetchGrokModels(key, request) : undefined,
      ]);
      if (api?.rejected)
        return {
          ...installed,
          status: "unauthenticated",
          message: "xAI rejected the key. Check XAI_API_KEY or sign in again.",
        };

      return {
        ...installed,
        status: "ready",
        models: cursorModels(cli.ok ? cli.stdout : "", api?.body ?? ""),
      };
    }),
});

const turnArgs = (input: HarnessTurnInput, legacy: boolean) => {
  const files = input.resolvedAttachments?.map((item) => "Attached file: " + item.path) ?? [];
  const prompt = [input.prompt, ...files].join("\n\n");
  const auto =
    input.interactionMode !== "plan" &&
    (input.runtimeMode === "auto" || input.runtimeMode === "full-access");
  const args = [...tokenizeLaunchArgs(input.config.launchArgs)];
  if (legacy) {
    args.push("-p", "--output-format", "stream-json", "--model", input.model);
    if (input.providerSessionId) args.push("--resume", input.providerSessionId);
    if (auto) args.push("--force");
    return [...args, "--", prompt];
  }

  args.push("--no-auto-update");
  if (prompt.startsWith("-")) args.push(`--single=${prompt}`);
  else args.push("-p", prompt);
  args.push("--output-format", "streaming-json", "-m", input.model);
  if (input.providerSessionId) args.push("-r", input.providerSessionId);
  if (auto) args.push("--always-approve");

  return args;
};

const runTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const stream = cursorStream(input);
  if (input.signal.aborted) return stream.finish();
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) throw new Error(spec.setupHint);

  const { env } = buildProviderRuntime("cursor", input.config, input.dataDir);
  let legacy = false;
  if (cursorAlias(executable)) {
    const version = await runCliProbe(
      executable,
      [...tokenizeLaunchArgs(input.config.launchArgs), "--version"],
      env,
    );
    if (input.signal.aborted) return stream.finish();
    if (!version.ok) throw new Error(safeErrorLine(version.stderr) || spec.setupHint);
    legacy = isLegacy(executable, version.stdout || version.stderr);
  }

  const target = resolveSpawnTarget(executable, turnArgs(input, legacy));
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
