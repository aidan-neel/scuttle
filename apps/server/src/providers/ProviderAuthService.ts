import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import type {
  AntigravityAuthMethod,
  ProviderAuthInfo,
  ProviderConfig,
  ProviderLoginSession,
  ProviderSnapshot,
  SaveProviderApiKeyResult,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import * as ProviderService from "../services/ProviderService.ts";
import { buildProviderRuntime, runCliProbe } from "./adapterSupport.ts";
import {
  cursorAlias,
  getBuiltInProviderSpec,
  resolveExecutable,
  tokenizeLaunchArgs,
} from "./catalog.ts";
import { redactSecrets, safeErrorLine } from "./loginOutput.ts";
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
import { runCliWithStdin } from "./providerLoginProcess.ts";
import { makeLoginSupervisor, type StartLoginOptions } from "./providerLoginSupervisor.ts";
import { toLoginSession } from "./providerLoginSession.ts";
import { terminalLoginCommand } from "./providerTerminalCommand.ts";
import { hydrateShellPath } from "./shellPath.ts";

const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_RETENTION_MS = 5 * 60_000;
const DEFAULT_VERIFY_TIMEOUT_MS = 20_000;
const HINT_TIMEOUT_MS = 5_000;
const COMMAND_TIMEOUT_MS = 15_000;

export interface ProviderAuthOptions {
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly loginTimeoutMs?: number;
  readonly retentionMs?: number;
  readonly verifyTimeoutMs?: number;
}

export class ProviderAuthService extends Context.Service<
  ProviderAuthService,
  {
    readonly listInfo: () => Effect.Effect<ReadonlyArray<ProviderAuthInfo>>;
    readonly getInfo: (id: ProviderId) => Effect.Effect<ProviderAuthInfo, ProviderAuthError>;
    readonly startLogin: (
      id: ProviderId,
      options?: StartLoginOptions,
    ) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly getLogin: (
      id: ProviderId,
      sessionId: string,
    ) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly submitLoginCode: (
      id: ProviderId,
      sessionId: string,
      code: string,
    ) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly cancelLogin: (
      id: ProviderId,
      sessionId: string,
    ) => Effect.Effect<ProviderLoginSession, ProviderAuthError>;
    readonly saveApiKey: (
      id: ProviderId,
      apiKey: string,
    ) => Effect.Effect<SaveProviderApiKeyResult, ProviderAuthError>;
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

const make = (options: ProviderAuthOptions = {}) =>
  Effect.gen(function* () {
    const { dataDir } = yield* ServerConfig.ServerConfig;
    const providers = yield* ProviderService.ProviderService;
    const scope = yield* Effect.scope;
    const fetchFn = options.fetch ?? fetch;
    const now = options.now ?? Date.now;
    const hints = new Map<string, string>();
    const supervisor = makeLoginSupervisor({
      dataDir,
      providers,
      scope,
      now,
      loginTimeoutMs: options.loginTimeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS,
      retentionMs: options.retentionMs ?? DEFAULT_RETENTION_MS,
      verifyTimeoutMs: options.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS,
      clearHint: (id) => hints.delete(id),
    });

    const getProviderConfig = (id: ProviderId) =>
      providers.getConfig(id).pipe(Effect.mapError(fromProviderError));

    const refreshAfterChange = (config: ProviderConfig) => {
      hints.delete(config.id);
      return providers.refreshOne(config.id).pipe(Effect.mapError(fromProviderError));
    };

    const startLogin = Effect.fn("ProviderAuthService.startLogin")(function* (
      id: ProviderId,
      options?: StartLoginOptions,
    ) {
      const config = yield* getProviderConfig(id);
      const { login } = getAuthCapabilities(config.kind);
      if (login.kind === "terminal")
        return yield* invalid(
          `Run \`${terminalCommand(config, login.command)}\` in a terminal to sign in to ${config.name}.`,
        );
      if (login.kind === "none")
        return yield* invalid(`${config.name} doesn't have a sign-in step here.`);
      return yield* supervisor.start(config, options);
    });

    const getLogin = Effect.fn("ProviderAuthService.getLogin")(function* (
      id: ProviderId,
      sessionId: string,
    ) {
      yield* getProviderConfig(id);
      return yield* supervisor.get(id, sessionId);
    });

    const submitLoginCode = Effect.fn("ProviderAuthService.submitLoginCode")(function* (
      id: ProviderId,
      sessionId: string,
      code: string,
    ) {
      yield* getProviderConfig(id);
      return yield* supervisor.submitCode(id, sessionId, code);
    });

    const cancelLogin = Effect.fn("ProviderAuthService.cancelLogin")(function* (
      id: ProviderId,
      sessionId: string,
    ) {
      yield* getProviderConfig(id);
      return yield* supervisor.cancel(id, sessionId);
    });

    const terminalCommand = (config: ProviderConfig, command: string): string => {
      try {
        const { env } = buildProviderRuntime(config.kind, config, dataDir);
        const alias =
          config.kind === "cursor" && cursorAlias(resolveExecutable(config.binaryPath, "grok"));

        return terminalLoginCommand({
          command: alias ? `${alias} login` : command,
          env,
          baseEnv: process.env,
          platform: process.platform,
        });
      } catch {
        return command;
      }
    };

    const authArgs = (config: ProviderConfig, args: ReadonlyArray<string>) =>
      config.kind === "devin" || config.kind === "cursor"
        ? [...tokenizeLaunchArgs(config.launchArgs), ...args]
        : args;

    const fetchAccountHint = async (config: ProviderConfig, resolvedPath: string) => {
      const hint = getAuthRuntimeSpec(config.kind).accountHint;
      if (hint === null) return null;
      try {
        const runtime = buildProviderRuntime(config.kind, config, dataDir);
        if (config.kind === "antigravity" && runtime.extraLaunchArgs.length > 0) return null;
        const result = await runCliProbe(
          resolvedPath,
          authArgs(config, hint.args),
          runtime.env,
          HINT_TIMEOUT_MS,
        );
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
        if (hint !== null) hints.set(snapshot.id, hint);
        return hint;
      });

    const infoFor = Effect.fn("ProviderAuthService.infoFor")(function* (
      snapshot: ProviderSnapshot,
    ) {
      const summary = getKeySummary(dataDir, snapshot.id);
      const hint = yield* accountHint(snapshot);
      const live = supervisor.liveFor(snapshot.id);
      const capabilities = getAuthCapabilities(snapshot.kind);
      return {
        providerId: snapshot.id,
        capabilities:
          capabilities.login.kind === "terminal"
            ? {
                ...capabilities,
                login: {
                  kind: "terminal",
                  command: terminalCommand(snapshot, capabilities.login.command),
                },
              }
            : capabilities,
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

    const storeApiKey = (
      config: ProviderConfig,
      spec: ApiKeyRuntime,
      apiKey: string,
      previousAuthMethod: AntigravityAuthMethod | null | undefined,
    ) =>
      Effect.gen(function* () {
        const { sink } = spec;
        if (sink.kind === "cli") {
          yield* Effect.promise(() => hydrateShellPath());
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
              ...(previousAuthMethod === undefined ? {} : { previousAuthMethod }),
            }),
          catch: () =>
            invalid("Couldn't save the key. Check that Scuttle can write to its data folder."),
        });
      });

    const reprobeAfterKeyChange = (
      config: ProviderConfig,
      authMethod: AntigravityAuthMethod | null | undefined,
    ) => {
      if (authMethod === undefined) return refreshAfterChange(config);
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
      if (formatError !== null) return { kind: "rejected", message: formatError } as const;

      const rejection = yield* Effect.promise(() => verifyApiKey(fetchFn, spec, apiKey));
      if (rejection !== null) return { kind: "rejected", message: rejection } as const;

      const keyMethod = spec.sink.kind === "env" ? spec.sink.authMethod : undefined;
      const previousMethod =
        keyMethod === undefined
          ? undefined
          : config.authMethod === keyMethod
            ? (getCredential(dataDir, id)?.previousAuthMethod ?? null)
            : (config.authMethod ?? null);
      yield* storeApiKey(config, spec, apiKey, previousMethod);
      const snapshot = yield* reprobeAfterKeyChange(config, keyMethod);
      return { kind: "saved", info: yield* infoFor(snapshot) } as const;
    });

    const dropStoredKey = (config: ProviderConfig) =>
      Effect.gen(function* () {
        const removed = yield* Effect.try({
          try: () => removeCredential(dataDir, config.id),
          catch: () => invalid("Couldn't remove the saved key. Check Scuttle's data folder."),
        });
        const restoresMethod =
          removed !== null &&
          config.kind === "antigravity" &&
          config.authMethod === "gemini-api-key";
        return yield* reprobeAfterKeyChange(
          config,
          restoresMethod ? (removed.previousAuthMethod ?? null) : undefined,
        );
      });

    const runSignOutCommand = (config: ProviderConfig) =>
      Effect.gen(function* () {
        const runtime = buildProviderRuntime(config.kind, config, dataDir);
        if (config.kind === "antigravity") {
          const dirs = [
            runtime.authDir,
            ...(runtime.extraLaunchArgs.length === 0 && runtime.authDir !== undefined
              ? [
                  NodePath.join(runtime.authDir, "antigravity-cli"),
                  NodePath.join(runtime.authDir, "antigravity-acp"),
                ]
              : []),
          ].filter((dir): dir is string => dir !== undefined);
          yield* Effect.promise(() =>
            Promise.all(
              dirs.flatMap((dir) =>
                ["acp_token.json", "antigravity-oauth-token"].map((file) =>
                  NodeFS.rm(NodePath.join(dir, file), { force: true }).catch(() => {}),
                ),
              ),
            ),
          );
          if (runtime.extraLaunchArgs.length > 0) return;
        }
        const args = getAuthRuntimeSpec(config.kind).signOutArgs;
        yield* Effect.promise(() => hydrateShellPath());
        const executable = resolveExecutable(
          config.binaryPath,
          getBuiltInProviderSpec(config.kind).defaultBinary,
        );
        if (args === null || executable === undefined) return;
        const result = yield* Effect.promise(() =>
          runCliProbe(executable, authArgs(config, args), runtime.env, COMMAND_TIMEOUT_MS),
        );
        if (result.ok || config.kind === "antigravity") return;
        const line = safeErrorLine(result.stderr || result.stdout) || "It didn't finish in time.";
        return yield* invalid(`Couldn't sign out of ${config.name}. ${redactSecrets(line)}`);
      });

    const signOutProvider = (config: ProviderConfig) =>
      Effect.gen(function* () {
        yield* supervisor.stopProvider(config.id);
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

    yield* Effect.addFinalizer(() => Effect.promise(supervisor.stopAll));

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
