import * as NodeOS from "node:os";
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
import { getBuiltInProviderSpec, resolveExecutable, tokenizeLaunchArgs } from "./catalog.ts";
import { errorMessage, isObject } from "./guards.ts";
import { safeErrorLine } from "./loginOutput.ts";
import { museEvents } from "./museEvents.ts";
import { handleMuseRequest } from "./museRequests.ts";
import { decodeMuseCatalog, initializeMuse, museModel, openMuseSession } from "./museSession.ts";
import type { ResolvedProviderRuntime } from "./shadowHomes.ts";
import { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import { filterImageAttachments, toBase64 } from "./types.ts";

const spec = getBuiltInProviderSpec("muse");
const authError =
  /not logged in|log\s*in|sign\s*in|unauthenticated|auth(?:entication)?[ _-]?required|unauthorized|missing api key/i;
const serveArgs = (runtime: ResolvedProviderRuntime, launchArgs: string) => [
  "serve",
  ...runtime.extraLaunchArgs,
  ...tokenizeLaunchArgs(launchArgs),
];

const probe: ProbeableAdapter["probe"] = (config, options) =>
  Effect.promise(async (): Promise<ProviderSnapshot> => {
    const { base, unavailable, buildRuntime } = startProbe("muse", config, spec, options);
    if (!config.enabled) return { ...base, status: "disabled" };
    const resolvedPath = resolveExecutable(config.binaryPath, spec.defaultBinary);
    if (!resolvedPath)
      return unavailable(
        "Muse Code CLI not found. Install Muse Code or configure its binary path.",
      );

    const built = buildRuntime();
    if (!built.ok) return unavailable(built.message, resolvedPath);
    const { runtime } = built;
    const args = serveArgs(runtime, config.launchArgs);
    let rpc: StdioJsonRpcProcess | undefined;
    try {
      rpc = new StdioJsonRpcProcess({
        command: resolvedPath,
        args,
        cwd: NodeOS.homedir(),
        env: runtime.env,
        replaceEnv: true,
      });
      const { serverInfo } = await initializeMuse(rpc);
      const catalog = decodeMuseCatalog(await rpc.request("model/list", {}, 7_000));
      const models = catalog.models.length ? catalog.models.map(museModel) : base.models;
      const snapshot = { ...base, resolvedPath, version: serverInfo.version, models };
      const providerIndex = args.indexOf("--provider");
      const provider = providerIndex < 0 ? catalog.providerId : args[providerIndex + 1];
      if (provider === "meta" && !runtime.env.META_API_KEY) {
        const usage = await runCliProbe(resolvedPath, ["usage", "--json"], runtime.env);
        if (!usage.ok && authError.test(usage.stderr || usage.stdout)) {
          return { ...snapshot, status: "unauthenticated", message: spec.setupHint };
        }
      }

      return { ...snapshot, status: "ready" };
    } catch (error) {
      const message = formatMuseProbeError(error);
      if (authError.test(message))
        return { ...base, resolvedPath, status: "unauthenticated", message: spec.setupHint };
      return unavailable(message, resolvedPath);
    } finally {
      await rpc?.close();
    }
  });

const formatMuseProbeError = (error: unknown): string => {
  const raw = errorMessage(error)
    .replace(/^Process\s+"[^"]+"\s+exited with code \d+:\s*/i, "")
    .replace(/^muse serve:\s*exit reason recorded:\s*error\s*\(/i, "");
  const clean = raw.replace(/\)\s*$/, "").trim();
  const recoveryIndex = clean.indexOf("Recovery:");
  const primary = recoveryIndex > 0 ? clean.slice(0, recoveryIndex).trim() : clean;
  return safeErrorLine(primary || raw, 480);
};

const decodeTurn = Schema.decodeUnknownSync(Schema.Struct({ turnId: Schema.NonEmptyString }));

const runTurn: ProbeableAdapter["runTurn"] = async (input) => {
  if (input.signal.aborted) return { interrupted: true };
  const command = resolveExecutable(input.config.binaryPath, spec.defaultBinary);
  if (!command) throw new Error("Muse Code CLI not found. Configure it in Settings.");
  const runtime = buildProviderRuntime("muse", input.config, input.dataDir);
  const stream = museEvents(input.emit);
  const done = Promise.withResolvers<{ interrupted: boolean }>();
  let sessionId: string | undefined;
  let turnId: string | undefined;
  let interrupt: Promise<unknown> | undefined;
  const recordTurnStart = (raw: unknown) => {
    const started = decodeTurn(raw);
    if (turnId) return;
    turnId = started.turnId;
    input.onPromptReceived?.();
  };

  const rpc = new StdioJsonRpcProcess({
    command,
    args: serveArgs(runtime, input.config.launchArgs),
    cwd: input.cwd,
    env: { ...runtime.env, ...input.extraEnv },
    replaceEnv: true,
    onStarted: input.onProviderStarted,
    killTreeOnFinish: input.threadRole === "worker",
    onNotification: ({ method, params }) => {
      if (!sessionId || !isObject(params) || params.sessionId !== sessionId) return;
      if (turnId && params.turnId && params.turnId !== turnId) return;
      try {
        if (method === "turn/started") recordTurnStart(params);
        const terminal = stream.notify(method, params);
        if (terminal) done.resolve(terminal);
      } catch (error) {
        done.reject(error);
      }
    },
    onRequest: async ({ method, params }) => {
      setImmediate(() => {
        try {
          handleMuseRequest(rpc, input, method, params, done.reject);
        } catch (error) {
          done.reject(error);
        }
      });

      return {};
    },
  });

  const onAbort = () => {
    if (sessionId) {
      interrupt = rpc
        .request(
          "turn/interrupt",
          { commandId: Bun.randomUUIDv7(), sessionId, ...omitUndefined({ turnId }) },
          1500,
        )
        .catch(() => undefined);
    }
    done.resolve({ interrupted: true });
  };
  input.signal.addEventListener("abort", onAbort, { once: true });

  const start = async () => {
    const { grantedCapabilities } = await initializeMuse(rpc);
    input.signal.throwIfAborted();
    const session = await openMuseSession(rpc, input, grantedCapabilities);
    input.signal.throwIfAborted();
    sessionId = session.sessionId;
    const images = filterImageAttachments(input.resolvedAttachments).map((image) => ({
      type: "image",
      base64Data: toBase64(image.bytes),
      mediaType: image.mimeType,
    }));

    const started = await rpc.request("turn/start", {
      commandId: Bun.randomUUIDv7(),
      sessionId,
      input: [...images, { type: "text", text: session.prompt }],
      ...omitUndefined({ reasoningEffort: input.effort }),
    });
    recordTurnStart(started);
  };

  try {
    void start().catch(done.reject);
    const terminal = await Promise.race([
      done.promise,
      rpc.exited.then((code) => {
        throw new Error(
          safeErrorLine(rpc.stderr) || `Muse exited before completing the turn (code ${code}).`,
        );
      }),
    ]);

    return {
      ...stream.result(),
      ...omitUndefined({ providerSessionId: sessionId }),
      ...(terminal.interrupted || input.signal.aborted ? { interrupted: true } : {}),
    };
  } finally {
    input.signal.removeEventListener("abort", onAbort);
    await interrupt;
    if (input.signal.aborted) rpc.abort();
    else await rpc.close();
  }
};

export const museAdapter: ProbeableAdapter = { kind: "muse", probe, runTurn };
