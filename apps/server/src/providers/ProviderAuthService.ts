import * as NodeCrypto from "node:crypto";
import type {
  AntigravityAuthMethod,
  ProviderAuthInfo,
  ProviderConfig,
  ProviderLoginSession,
  ProviderLoginSessionId,
  ProviderSnapshot,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerConfig from "../config.ts";
import * as ProviderService from "../services/ProviderService.ts";
import { buildProviderRuntime, runCliProbe } from "./adapterSupport.ts";
import { getBuiltInProviderSpec, resolveExecutable } from "./catalog.ts";
import { errorMessage } from "./guards.ts";
import {
  lastMeaningfulLine,
  parseLoginOutput,
  redactSecrets,
  safeErrorLine,
} from "./loginOutput.ts";
import { ProviderAuthError } from "./providerAuthError.ts";
import { apiKeyFormatError, verifyApiKey } from "./providerApiKeyCheck.ts";
import {
  type ApiKeyRuntime,
  deriveAuthStatus,
  getAuthCapabilities,
  getAuthRuntimeSpec,
} from "./providerAuthCatalog.ts";
import {
  getCredential,
  getKeySummary,
  maskApiKey,
  removeCredential,
  saveCredential,
} from "./providerKeyStore.ts";
import { runCliWithStdin, spawnLoginProcess } from "./providerLoginProcess.ts";
import {
  isFinishedState,
  type LiveLogin,
  settleStarting,
  stateOnOutput,
  toLoginSession,
} from "./providerLoginSession.ts";

const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_RETENTION_MS = 5 * 60_000;
const SETTLE_MS = 1_500;
const HINT_TIMEOUT_MS = 5_000;
const COMMAND_TIMEOUT_MS = 15_000;

export interface ProviderAuthOptions {
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly loginTimeoutMs?: number;
  readonly retentionMs?: number;
}

export class ProviderAuthService extends Context.Service<
  ProviderAuthService,
  {
    readonly listInfo: () => Effect.Effect<ReadonlyArray<ProviderAuthInfo>>;
    readonly getInfo: (id: ProviderId) => Effect.Effect<ProviderAuthInfo, ProviderAuthError>;
    readonly startLogin: (id: ProviderId) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly getLogin: (id: ProviderId) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly submitLoginCode: (
      id: ProviderId,
      code: string,
    ) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly cancelLogin: (
      id: ProviderId,
    ) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly saveApiKey: (
      id: ProviderId,
      apiKey: string,
    ) => Effect.Effect<ProviderAuthInfo, ProviderAuthError>;
    readonly removeApiKey: (id: ProviderId) => Effect.Effect<ProviderAuthInfo, ProviderAuthError>;
    readonly signOut: (id: ProviderId) => Effect.Effect<ProviderAuthInfo, ProviderAuthError>;
  }
>()("scuttle/server/ProviderAuthService") {}

const fromProviderError = (error: { readonly message: string }) =>
  new ProviderAuthError({
    reason: error.message.includes("was not found") ? "not_found" : "invalid",
    detail: error.message,
  });

const invalid = (detail: string) => new ProviderAuthError({ reason: "invalid", detail });

const describeDuration = (ms: number): string => {
  if (ms < 60_000) {
    const seconds = Math.max(1, Math.round(ms / 1_000));
    return seconds === 1 ? "1 second" : `${seconds} seconds`;
  }
  const minutes = Math.round(ms / 60_000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
};

const make = (options: ProviderAuthOptions = {}) =>
  Effect.gen(function* () {
    const { dataDir } = yield* ServerConfig.ServerConfig;
    const providers = yield* ProviderService.ProviderService;
    const scope = yield* Effect.scope;
    const fetchFn = options.fetch ?? fetch;
    const now = options.now ?? Date.now;
    const loginTimeoutMs = options.loginTimeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
    const retentionMs = options.retentionMs ?? DEFAULT_RETENTION_MS;

    const lives = new Map<string, LiveLogin>();
    const hints = new Map<string, string | null>();

    const getProviderConfig = (id: ProviderId) =>
      providers.getConfig(id).pipe(Effect.mapError(fromProviderError));

    const liveFor = (id: string): LiveLogin | null => {
      const live = lives.get(id);
      if (live === undefined) return null;
      if (live.finishedAtMs !== null && now() - live.finishedAtMs > retentionMs) {
        lives.delete(id);
        return null;
      }
      return live;
    };

    const clearTimers = (live: LiveLogin) => {
      clearTimeout(live.timeoutTimer ?? undefined);
      clearTimeout(live.settleTimer ?? undefined);
      live.timeoutTimer = null;
      live.settleTimer = null;
    };

    const finish = (live: LiveLogin, state: LiveLogin["state"]): boolean => {
      if (isFinishedState(live.state)) return false;
      clearTimers(live);
      live.state = state;
      live.finishedAtMs = now();
      return true;
    };

    const stopLive = async (live: LiveLogin, state: LiveLogin["state"]): Promise<void> => {
      if (finish(live, state)) await live.process?.terminate();
    };

    const failLive = (live: LiveLogin, reason: "spawn" | "exited", message: string) =>
      finish(live, { kind: "failed", reason, message });

    const handleOutput = (live: LiveLogin) => {
      const proc = live.process;
      if (proc === null) return;
      live.state = stateOnOutput(live.state, parseLoginOutput(proc.output()));
      if (live.state.kind !== "starting" || live.settleTimer !== null) return;
      live.settleTimer = setTimeout(() => {
        live.settleTimer = null;
        live.state = settleStarting(live.state, parseLoginOutput(proc.output()));
      }, SETTLE_MS);
    };

    const launch = (live: LiveLogin, config: ProviderConfig, args: ReadonlyArray<string>) => {
      const spec = getBuiltInProviderSpec(config.kind);
      const executable = resolveExecutable(config.binaryPath, spec.defaultBinary);
      if (executable === undefined) {
        const install = getAuthCapabilities(config.kind).installCommand;
        const hint = install === null ? "" : ` Install it with \`${install}\` and try again.`;
        failLive(live, "spawn", `${config.name} isn't installed.${hint}`);
        return;
      }
      try {
        const { env } = buildProviderRuntime(config.kind, config, dataDir);
        live.process = spawnLoginProcess({
          executable,
          args,
          env,
          onOutput: () => handleOutput(live),
        });
      } catch (error) {
        failLive(
          live,
          "spawn",
          `Couldn't start ${config.name}: ${safeErrorLine(errorMessage(error))}`,
        );
      }
    };

    const refreshAfterChange = (config: ProviderConfig) => {
      hints.delete(config.id);
      return providers.refreshOne(config.id).pipe(Effect.mapError(fromProviderError));
    };

    const superviseLogin = (live: LiveLogin, config: ProviderConfig) =>
      Effect.gen(function* () {
        const proc = live.process;
        if (proc === null) return;
        const code = yield* Effect.promise(() => proc.exited);
        if (isFinishedState(live.state)) return;

        clearTimers(live);
        if (code !== 0) {
          const line = lastMeaningfulLine(proc.output());
          const detail = line === null ? `exited with code ${code}` : `didn't finish: ${line}`;
          failLive(live, "exited", `${config.name} sign-in ${detail}.`);
          return;
        }

        live.state = { kind: "verifying" };
        hints.delete(config.id);
        const snapshot = yield* providers.refreshOne(config.id).pipe(Effect.option);
        if (Option.isSome(snapshot) && snapshot.value.status === "ready") {
          if (getCredential(dataDir, config.id)?.sink.kind === "cli")
            removeCredential(dataDir, config.id);
          finish(live, { kind: "connected" });
          return;
        }
        finish(live, {
          kind: "failed",
          reason: "not_authenticated",
          message: `${config.name} finished login but still reports signed out. Try again.`,
        });
      });

    const startLogin = Effect.fn("ProviderAuthService.startLogin")(function* (id: ProviderId) {
      const config = yield* getProviderConfig(id);
      const { login } = getAuthCapabilities(config.kind);
      if (login.kind === "terminal")
        return yield* invalid(
          `Run \`${login.command}\` in a terminal to sign in to ${config.name}.`,
        );
      if (login.kind === "none")
        return yield* invalid(`${config.name} doesn't have a sign-in step here.`);

      const previous = lives.get(id);
      if (previous !== undefined)
        yield* Effect.promise(() => stopLive(previous, { kind: "cancelled" }));

      const startedAtMs = now();
      const live: LiveLogin = {
        id: NodeCrypto.randomUUID() as ProviderLoginSessionId,
        providerId: id,
        startedAtMs,
        expiresAtMs: startedAtMs + loginTimeoutMs,
        state: { kind: "starting" },
        finishedAtMs: null,
        process: null,
        timeoutTimer: null,
        settleTimer: null,
      };
      lives.set(id, live);

      launch(live, config, getAuthRuntimeSpec(config.kind).loginArgs ?? []);
      if (live.process === null) return toLoginSession(live);

      live.timeoutTimer = setTimeout(() => {
        const message = `Sign-in timed out after ${describeDuration(loginTimeoutMs)}. Start again when you're ready.`;
        void stopLive(live, { kind: "failed", reason: "timeout", message });
      }, loginTimeoutMs);
      yield* superviseLogin(live, config).pipe(Effect.forkIn(scope));
      return toLoginSession(live);
    });

    const requireLive = (id: ProviderId) =>
      Effect.fromNullishOr(liveFor(id)).pipe(
        Effect.mapError(
          () =>
            new ProviderAuthError({ reason: "not_found", detail: "No sign-in has been started." }),
        ),
      );

    const getLogin = Effect.fn("ProviderAuthService.getLogin")(function* (id: ProviderId) {
      return toLoginSession(yield* requireLive(id));
    });

    const submitLoginCode = Effect.fn("ProviderAuthService.submitLoginCode")(function* (
      id: ProviderId,
      code: string,
    ) {
      const live = yield* requireLive(id);
      const proc = live.process;
      const cleaned = code.replace(/[\r\n]+/g, "").trim();
      if (live.state.kind !== "awaiting_user" || proc === null || cleaned.length === 0)
        return yield* new ProviderAuthError({
          reason: "conflict",
          detail: "This sign-in isn't waiting for a code. Start it again.",
        });
      yield* Effect.try({
        try: () => proc.writeLine(cleaned),
        catch: () =>
          new ProviderAuthError({
            reason: "conflict",
            detail: "This sign-in already finished. Start it again.",
          }),
      });
      return toLoginSession(live);
    });

    const cancelLogin = Effect.fn("ProviderAuthService.cancelLogin")(function* (id: ProviderId) {
      const live = yield* requireLive(id);
      yield* Effect.promise(() => stopLive(live, { kind: "cancelled" }));
      return toLoginSession(live);
    });

    const fetchAccountHint = async (config: ProviderConfig, resolvedPath: string) => {
      const hint = getAuthRuntimeSpec(config.kind).accountHint;
      if (hint === null) return null;
      try {
        const { env } = buildProviderRuntime(config.kind, config, dataDir);
        const result = await runCliProbe(resolvedPath, hint.args, env, HINT_TIMEOUT_MS);
        return result.ok ? hint.parse(result.stdout || result.stderr) : null;
      } catch {
        return null;
      }
    };

    const accountHint = (snapshot: ProviderSnapshot) =>
      Effect.gen(function* () {
        const cached = hints.get(snapshot.id);
        if (snapshot.status !== "ready" || snapshot.resolvedPath === undefined) return null;
        if (cached !== undefined) return cached;
        const resolvedPath = snapshot.resolvedPath;
        const hint = yield* Effect.promise(() => fetchAccountHint(snapshot, resolvedPath));
        hints.set(snapshot.id, hint);
        return hint;
      });

    const infoFor = Effect.fn("ProviderAuthService.infoFor")(function* (
      snapshot: ProviderSnapshot,
    ) {
      const summary = getKeySummary(dataDir, snapshot.id);
      const hint = yield* accountHint(snapshot);
      const live = liveFor(snapshot.id);
      return {
        providerId: snapshot.id,
        capabilities: getAuthCapabilities(snapshot.kind),
        status: deriveAuthStatus(snapshot, summary, hint),
        apiKey: summary,
        login: live === null ? null : toLoginSession(live),
      } satisfies ProviderAuthInfo;
    });

    const listInfo = Effect.fn("ProviderAuthService.listInfo")(function* () {
      const snapshots = yield* providers.listSnapshots();
      return yield* Effect.forEach(snapshots, infoFor, { concurrency: "unbounded" });
    });

    const getInfo = Effect.fn("ProviderAuthService.getInfo")(function* (id: ProviderId) {
      const config = yield* getProviderConfig(id);
      const snapshots = yield* providers.listSnapshots();
      const snapshot =
        snapshots.find((entry) => entry.id === id) ??
        (yield* providers.refreshOne(config.id).pipe(Effect.mapError(fromProviderError)));
      return yield* infoFor(snapshot);
    });

    const storeApiKey = (config: ProviderConfig, spec: ApiKeyRuntime, apiKey: string) =>
      Effect.gen(function* () {
        const { sink } = spec;
        if (sink.kind === "cli") {
          const executable = resolveExecutable(
            config.binaryPath,
            getBuiltInProviderSpec(config.kind).defaultBinary,
          );
          if (executable === undefined)
            return yield* invalid(`${config.name} isn't installed, so it can't store the key.`);
          const { env } = buildProviderRuntime(config.kind, config, dataDir);
          const result = yield* Effect.promise(() =>
            runCliWithStdin(executable, sink.args, env, apiKey, COMMAND_TIMEOUT_MS),
          );
          if (!result.ok) {
            const output = safeErrorLine(result.output.replaceAll(apiKey, "[redacted]"));
            return yield* invalid(`${config.name} couldn't save the key. ${output}`.trim());
          }
        }
        yield* Effect.try({
          try: () =>
            saveCredential(dataDir, config.id, {
              secret: sink.kind === "env" ? apiKey : null,
              masked: maskApiKey(apiKey),
              sink: sink.kind === "env" ? { kind: "env", name: sink.name } : { kind: "cli" },
              savedAt: new Date(now()).toISOString(),
            }),
          catch: () =>
            invalid("Couldn't save the key. Check that Scuttle can write to its data folder."),
        });
      });

    const reprobeAfterKeyChange = (
      config: ProviderConfig,
      authMethod: AntigravityAuthMethod | null,
    ) => {
      if (config.kind !== "antigravity") return refreshAfterChange(config);
      hints.delete(config.id);
      return providers
        .updateConfig(config.id, { authMethod })
        .pipe(Effect.mapError(fromProviderError));
    };

    const saveApiKey = Effect.fn("ProviderAuthService.saveApiKey")(function* (
      id: ProviderId,
      rawKey: string,
    ) {
      const config = yield* getProviderConfig(id);
      const spec = getAuthRuntimeSpec(config.kind).apiKey;
      if (spec === null) return yield* invalid(`${config.name} doesn't use API keys.`);

      const apiKey = rawKey.trim();
      const formatError = apiKeyFormatError(spec, apiKey);
      if (formatError !== null) return yield* invalid(formatError);

      const rejection = yield* Effect.promise(() => verifyApiKey(fetchFn, spec, apiKey));
      if (rejection !== null) return yield* invalid(rejection);

      yield* storeApiKey(config, spec, apiKey);
      const snapshot = yield* reprobeAfterKeyChange(
        config,
        spec.sink.kind === "env" && spec.sink.authMethod !== undefined
          ? spec.sink.authMethod
          : null,
      );
      return yield* infoFor(snapshot);
    });

    const dropStoredKey = (config: ProviderConfig) =>
      Effect.gen(function* () {
        const removed = yield* Effect.try({
          try: () => removeCredential(dataDir, config.id),
          catch: () => invalid("Couldn't remove the saved key. Check Scuttle's data folder."),
        });
        return removed === null
          ? yield* refreshAfterChange(config)
          : yield* reprobeAfterKeyChange(config, null);
      });

    const runSignOutCommand = (config: ProviderConfig) =>
      Effect.gen(function* () {
        const args = getAuthRuntimeSpec(config.kind).signOutArgs;
        const executable = resolveExecutable(
          config.binaryPath,
          getBuiltInProviderSpec(config.kind).defaultBinary,
        );
        if (args === null || executable === undefined) return;
        const { env } = buildProviderRuntime(config.kind, config, dataDir);
        const result = yield* Effect.promise(() =>
          runCliProbe(executable, args, env, COMMAND_TIMEOUT_MS),
        );
        if (result.ok) return;
        const line = safeErrorLine(result.stderr || result.stdout) || "It didn't finish in time.";
        return yield* invalid(`Couldn't sign out of ${config.name}. ${redactSecrets(line)}`);
      });

    const signOutProvider = (config: ProviderConfig) =>
      Effect.gen(function* () {
        const live = lives.get(config.id);
        if (live !== undefined) yield* Effect.promise(() => stopLive(live, { kind: "cancelled" }));
        if (getAuthCapabilities(config.kind).signOut) yield* runSignOutCommand(config);
        return yield* infoFor(yield* dropStoredKey(config));
      });

    const removeApiKey = Effect.fn("ProviderAuthService.removeApiKey")(function* (id: ProviderId) {
      const config = yield* getProviderConfig(id);
      const stored = getCredential(dataDir, id);
      if (stored?.sink.kind === "cli") return yield* signOutProvider(config);
      return yield* infoFor(yield* dropStoredKey(config));
    });

    const signOut = Effect.fn("ProviderAuthService.signOut")(function* (id: ProviderId) {
      return yield* signOutProvider(yield* getProviderConfig(id));
    });

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        const running = [...lives.values()];
        await Promise.all(running.map((live) => stopLive(live, { kind: "cancelled" })));
        lives.clear();
      }),
    );

    return ProviderAuthService.of({
      listInfo,
      getInfo,
      startLogin,
      getLogin,
      submitLoginCode,
      cancelLogin,
      saveApiKey,
      removeApiKey,
      signOut,
    });
  });

export const makeLayer = (options?: ProviderAuthOptions) =>
  Layer.effect(ProviderAuthService, make(options));
export const layer = makeLayer();
