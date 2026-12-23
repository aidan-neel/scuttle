import * as NodeCrypto from "node:crypto";
import {
  type ProviderConfig,
  type ProviderLoginSession,
  ProviderLoginSessionId,
} from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type * as ProviderService from "../services/ProviderService.ts";
import { buildProviderRuntime, runCliProbe } from "./adapterSupport.ts";
import { ANTIGRAVITY_STARTUP_MS } from "./antigravityPolicy.ts";
import { getBuiltInProviderSpec, resolveExecutable } from "./catalog.ts";
import { errorMessage } from "./guards.ts";
import { lastMeaningfulLine, parseLoginOutput, safeErrorLine } from "./loginOutput.ts";
import { ProviderAuthError } from "./providerAuthError.ts";
import { getAuthCapabilities, getAuthRuntimeSpec } from "./providerAuthCatalog.ts";
import { getCredential, removeCredential } from "./providerKeyStore.ts";
import { spawnLoginProcess } from "./providerLoginProcess.ts";
import { hydrateShellPath } from "./shellPath.ts";
import {
  isFinishedState,
  type LiveLogin,
  settleStarting,
  stateOnOutput,
  toLoginSession,
} from "./providerLoginSession.ts";

const SETTLE_MS = 1_500;
const STATUS_CHECK_TIMEOUT_MS = 10_000;

export interface LoginSupervisorDeps {
  readonly dataDir: string;
  readonly providers: ProviderService.ProviderService["Service"];
  readonly scope: Scope.Scope;
  readonly now: () => number;
  readonly loginTimeoutMs: number;
  readonly retentionMs: number;
  readonly verifyTimeoutMs: number | undefined;
  readonly clearHint: (id: ProviderId) => void;
}

const describeDuration = (ms: number): string => {
  if (ms < 60_000) {
    const seconds = Math.max(1, Math.round(ms / 1_000));
    return seconds === 1 ? "1 second" : `${seconds} seconds`;
  }
  const minutes = Math.round(ms / 60_000);
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
};

export interface StartLoginOptions {
  readonly remote?: boolean;
}

const isIsolatedAntigravity = (
  config: ProviderConfig,
  extraLaunchArgs: ReadonlyArray<string>,
): boolean => config.kind === "antigravity" && extraLaunchArgs.length > 0;

const isCancellable = (live: LiveLogin): boolean =>
  live.state.kind === "starting" || live.state.kind === "awaiting_user";

export const makeLoginSupervisor = (deps: LoginSupervisorDeps) => {
  const { dataDir, providers, now } = deps;
  const lives = new Map<ProviderId, LiveLogin>();
  const locks = new Map<ProviderId, Semaphore.Semaphore>();

  const serialized = <A, E>(id: ProviderId, effect: Effect.Effect<A, E>) => {
    const lock = locks.get(id) ?? Semaphore.makeUnsafe(1);
    locks.set(id, lock);
    return lock.withPermit(effect);
  };

  const liveFor = (id: ProviderId): LiveLogin | null => {
    const live = lives.get(id);
    if (live === undefined) return null;
    if (live.finishedAtMs !== null && now() - live.finishedAtMs > deps.retentionMs) {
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
    if (!isCancellable(live)) return;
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

  const loginEnv = (
    env: Record<string, string>,
    antigravityLogin: boolean,
  ): Record<string, string> => {
    const next: Record<string, string> = { ...env };
    if (antigravityLogin) {
      delete next.DISPLAY;
      delete next.WAYLAND_DISPLAY;
      delete next.AGY_ACP_ENABLE_OAUTH;
    }
    if (process.platform === "win32") return next;
    return { ...next, BROWSER: "true" };
  };

  const launch = (live: LiveLogin, config: ProviderConfig, options?: StartLoginOptions) => {
    const spec = getBuiltInProviderSpec(config.kind);
    const executable = resolveExecutable(config.binaryPath, spec.defaultBinary);
    if (executable === undefined) {
      const install = getAuthCapabilities(config.kind).installCommand;
      const hint = install === null ? "" : ` Install it with \`${install}\` and try again.`;
      failLive(live, "spawn", `${config.name} isn't installed.${hint}`);
      return;
    }
    try {
      const runtime = buildProviderRuntime(config.kind, config, dataDir);
      const authSpec = getAuthRuntimeSpec(config.kind);
      const antigravityLogin = config.kind === "antigravity";
      const args = antigravityLogin
        ? ["acp", ...runtime.extraLaunchArgs, "--login"]
        : options?.remote === true && authSpec.remoteLoginArgs !== undefined
          ? authSpec.remoteLoginArgs
          : (authSpec.loginArgs ?? []);
      live.process = spawnLoginProcess({
        executable,
        args,
        env: loginEnv(runtime.env, antigravityLogin),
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

  const statusCheckPasses = async (config: ProviderConfig): Promise<boolean | null> => {
    const check = getAuthRuntimeSpec(config.kind).statusCheck;
    if (check === null) return null;
    const runtime = buildProviderRuntime(config.kind, config, dataDir);
    if (isIsolatedAntigravity(config, runtime.extraLaunchArgs)) return null;
    await hydrateShellPath();
    const executable = resolveExecutable(
      config.binaryPath,
      getBuiltInProviderSpec(config.kind).defaultBinary,
    );
    if (executable === undefined) return false;
    const timeoutMs = Math.min(
      config.kind === "antigravity" ? ANTIGRAVITY_STARTUP_MS : STATUS_CHECK_TIMEOUT_MS,
      deps.verifyTimeoutMs ?? Infinity,
    );
    try {
      const result = await runCliProbe(executable, check.args, runtime.env, timeoutMs);
      return result.ok && check.isSignedIn(result.stdout || result.stderr);
    } catch {
      return false;
    }
  };

  const verifyLogin = (config: ProviderConfig) =>
    Effect.gen(function* () {
      const checked = yield* Effect.promise(() => statusCheckPasses(config));
      const refresh = providers.refreshOne(config.id).pipe(Effect.option);
      const snapshot = yield* refresh;
      if (config.kind !== "antigravity" && checked !== null) return checked;
      if (checked === false || Option.isNone(snapshot)) return false;
      if (config.kind !== "antigravity" || snapshot.value.status !== "unauthenticated")
        return snapshot.value.status === "ready";

      // The CLI can finish before the ACP session sees the new credentials.
      yield* Effect.sleep("500 millis");
      const retried = yield* refresh;
      return Option.isSome(retried) && retried.value.status === "ready";
    }).pipe(
      Effect.timeoutOption(
        deps.verifyTimeoutMs ?? (config.kind === "antigravity" ? 180_000 : 20_000),
      ),
    );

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
      deps.clearHint(config.id);
      const verified = yield* verifyLogin(config);
      if (Option.isSome(verified) && verified.value) {
        if (getCredential(dataDir, config.id)?.sink.kind === "cli")
          removeCredential(dataDir, config.id);
        finish(live, { kind: "connected" });
        return;
      }
      const message = Option.isNone(verified)
        ? `${config.name} sign-in couldn't be confirmed in time. Try again.`
        : `${config.name} finished login but still reports signed out. Try again.`;
      finish(live, { kind: "failed", reason: "not_authenticated", message });
    });

  const start = (
    config: ProviderConfig,
    options?: StartLoginOptions,
  ): Effect.Effect<ProviderLoginSession> =>
    serialized(
      config.id,
      Effect.gen(function* () {
        const previous = lives.get(config.id);
        if (previous !== undefined)
          yield* Effect.promise(() => stopLive(previous, { kind: "cancelled" }));

        const startedAtMs = now();
        const live: LiveLogin = {
          id: ProviderLoginSessionId.make(NodeCrypto.randomUUID()),
          providerId: config.id,
          startedAtMs,
          expiresAtMs: startedAtMs + deps.loginTimeoutMs,
          state: { kind: "starting" },
          finishedAtMs: null,
          process: null,
          timeoutTimer: null,
          settleTimer: null,
        };
        lives.set(config.id, live);

        yield* Effect.promise(() => hydrateShellPath());
        launch(live, config, options);
        if (live.process === null) return toLoginSession(live);

        live.timeoutTimer = setTimeout(() => {
          const message = `Sign-in timed out after ${describeDuration(deps.loginTimeoutMs)}. Start again when you're ready.`;
          void stopLive(live, { kind: "failed", reason: "timeout", message });
        }, deps.loginTimeoutMs);
        yield* superviseLogin(live, config).pipe(Effect.forkIn(deps.scope));
        return toLoginSession(live);
      }),
    );

  const requireLive = (id: ProviderId, sessionId: string) => {
    const live = liveFor(id);
    if (live === null)
      return Effect.fail(
        new ProviderAuthError({ reason: "not_found", detail: "No sign-in has been started." }),
      );
    if (live.id !== sessionId)
      return Effect.fail(
        new ProviderAuthError({
          reason: "conflict",
          detail: "This sign-in was replaced by a newer one.",
        }),
      );
    return Effect.succeed(live);
  };

  const get = (id: ProviderId, sessionId: string) =>
    requireLive(id, sessionId).pipe(Effect.map(toLoginSession));

  const cancel = (id: ProviderId, sessionId: string) =>
    serialized(
      id,
      Effect.gen(function* () {
        const live = yield* requireLive(id, sessionId);
        yield* Effect.promise(() => stopLive(live, { kind: "cancelled" }));
        return toLoginSession(live);
      }),
    );

  const submitCode = (id: ProviderId, sessionId: string, code: string) =>
    Effect.gen(function* () {
      const live = yield* requireLive(id, sessionId);
      const proc = live.process;
      const cleaned = code.replace(/[\r\n]+/g, "").trim();
      if (
        live.state.kind !== "awaiting_user" ||
        !live.state.acceptsCode ||
        proc === null ||
        cleaned.length === 0
      )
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

  const stopProvider = (id: ProviderId) =>
    serialized(
      id,
      Effect.promise(async () => {
        const live = lives.get(id);
        if (live !== undefined) await stopLive(live, { kind: "cancelled" });
      }),
    );

  const stopAll = async () => {
    const running = [...lives.values()];
    await Promise.all(running.map((live) => stopLive(live, { kind: "cancelled" })));
    lives.clear();
  };

  return { liveFor, start, get, cancel, submitCode, stopProvider, stopAll };
};

export type LoginSupervisor = ReturnType<typeof makeLoginSupervisor>;
