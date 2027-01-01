import type { ProviderModel, ProviderSnapshot } from "@scuttle/contracts";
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
  getBuiltInProviderSpec,
  parseVersionNumber,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { devinStream } from "./devinStream.ts";
import { asString, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { ABORTED_RUN_WAIT_MS } from "./processTermination.ts";
import { superviseProvider } from "./providerTree.ts";
import { isDevinSignedIn } from "./providerAuthCatalog.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "./types.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";
import { trackWorker } from "./workerProcesses.ts";

const spec = getBuiltInProviderSpec("devin");
const rows = Schema.Array(Schema.Unknown);
const decodeModels = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([rows, Schema.Struct({ models: rows })])),
);

const discoverModels = (stdout: string) => {
  const decoded = decodeModels(stdout);
  if (decoded._tag === "None") return spec.fallbackModels;
  const models = new Map<string, ProviderModel>();
  const entries = "models" in decoded.value ? decoded.value.models : decoded.value;

  for (const entry of entries) {
    const row = isObject(entry) ? entry : {};
    const slug = (
      asString(entry) ??
      asString(row.id) ??
      asString(row.uid) ??
      asString(row.slug) ??
      asString(row.name)
    )?.trim();
    if (!slug) continue;
    const name =
      asString(row.display_name) ??
      asString(row.displayName) ??
      asString(row.name) ??
      spec.fallbackModels.find((model) => model.slug === slug)?.name ??
      slug;
    const isDefault = row.is_default === true || row.isDefault === true || row.default === true;
    models.set(slug, { slug, name, efforts: [], isDefault });
  }

  const result = [...models.values()];
  if (!result.length) return spec.fallbackModels;
  const preferred = result.find((m) => m.isDefault) ?? models.get("swe") ?? result[0];

  return result.map((model) => ({ ...model, isDefault: model === preferred }));
};

const probe: ProbeableAdapter["probe"] = (config, options) =>
  Effect.promise(async (): Promise<ProviderSnapshot> => {
    const { base, buildRuntime, unavailable } = startProbe("devin", config, spec, options);
    if (!config.enabled) return { ...base, status: "disabled" };

    const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
    if (!resolvedPath) return unavailable("Devin CLI not found on PATH.");
    const built = buildRuntime();
    if (!built.ok) return unavailable(built.message, resolvedPath);

    const { env } = built.runtime;
    const launch = tokenizeLaunchArgs(config.launchArgs);
    const run = (...args: string[]) => runCliProbe(resolvedPath, [...launch, ...args], env);
    const version = await run("--version");
    if (!version.ok)
      return unavailable(
        safeErrorLine(version.stderr) || "Failed to execute Devin CLI.",
        resolvedPath,
      );

    const installed = {
      ...base,
      resolvedPath,
      ...omitUndefined({ version: parseVersionNumber(version.stdout || version.stderr) }),
    };
    const auth = await run("auth", "status");
    const hasKey = env.DEVIN_API_KEY?.trim() || env.WINDSURF_API_KEY?.trim();
    if (!hasKey && (!auth.ok || !isDevinSignedIn(auth.stdout + "\n" + auth.stderr))) {
      return {
        ...installed,
        status: "unauthenticated",
        message: "Run `devin auth login` to sign in.",
      };
    }

    const list = await run("models", "list", "--format", "json");

    return {
      ...installed,
      status: "ready",
      models: list.ok ? discoverModels(list.stdout) : spec.fallbackModels,
    };
  });

const permissionMode = ({ runtimeMode, interactionMode }: HarnessTurnInput) => {
  if (interactionMode === "plan" || runtimeMode === "approval-required") return "normal";
  return runtimeMode === "auto-accept-edits" ? "accept-edits" : "dangerous";
};

const readOutput = async (
  stdout: ReadableStream<Uint8Array>,
  stream: ReturnType<typeof devinStream>,
  json: boolean,
) => {
  let pending = "";
  let received = false;
  const decoder = new TextDecoder();
  for await (const bytes of stdout) {
    received = true;
    const chunk = decoder.decode(bytes, { stream: true });
    if (!json) {
      stream.append(chunk);
      continue;
    }

    pending += chunk;
    let end = pending.indexOf("\n");
    while (end !== -1) {
      stream.line(pending.slice(0, end + 1));
      pending = pending.slice(end + 1);
      end = pending.indexOf("\n");
    }
  }
  pending += decoder.decode();
  if (pending) stream.line(pending);

  return received;
};

const runTurn = async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  const executable = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!executable) throw new Error(spec.setupHint);
  const { env } = buildProviderRuntime("devin", input.config, input.dataDir);
  const images = input.resolvedAttachments?.map((item) => "Attached file: " + item.path) ?? [];
  const prompt = [input.prompt, ...images].join("\n\n");
  const launch = tokenizeLaunchArgs(input.config.launchArgs);
  const stream = devinStream(input);

  const run = async (json: boolean): Promise<HarnessTurnResult> => {
    if (input.signal.aborted) return stream.finish();
    const print = prompt.startsWith("-") ? [`--print=${prompt}`] : ["-p", prompt];
    const args = [...launch, ...print];
    if (json) args.push("--json");
    args.push(
      "--respect-workspace-trust",
      "false",
      "--model",
      input.model,
      "--permission-mode",
      permissionMode(input),
    );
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
      const [received, stderr, code] = await Promise.all([
        readOutput(proc.stdout, stream, json),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      const result = stream.finish();
      if (result.interrupted || code === 0) return result;
      if (json && !received && code === 2 && /unexpected argument '--json' found/.test(stderr)) {
        return run(false);
      }

      throw new Error(safeErrorLine(stderr) || "Devin exited with code " + code);
    } finally {
      input.signal.removeEventListener("abort", stop);
      if (proc.exitCode === null && proc.signalCode === null) stop();
      if (input.threadRole === "worker") {
        await Promise.race([tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
      }
    }
  };

  return run(true);
};

export const devinAdapter: ProbeableAdapter = { kind: "devin", probe, runTurn };
