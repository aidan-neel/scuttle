import { omitUndefined } from "@scuttle/shared/object";
import type {
  ProviderConfig,
  ProviderKind,
  ProviderModel,
  ProviderSnapshot,
} from "@scuttle/contracts";
import type * as Effect from "effect/Effect";
import { defaultServerConfig } from "../config.ts";
import { errorMessage } from "./guards.ts";
import { providerKeyEnv } from "./providerKeyStore.ts";
import { materializeProviderRuntime, type ResolvedProviderRuntime } from "./shadowHomes.ts";
import { withToolPath } from "./shellPath.ts";
import type { ToolActivityPresentation } from "./toolLabel.ts";
import type { HarnessAdapter, HarnessEvent } from "./types.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";

export interface ProbeOptions {
  readonly dataDir?: string;
}

export type ProbeableAdapter = Omit<HarnessAdapter, "probe"> & {
  readonly probe: (
    config: ProviderConfig,
    options?: ProbeOptions,
  ) => Effect.Effect<ProviderSnapshot>;
};

export const buildProviderRuntime = (
  kind: ProviderKind,
  config: ProviderConfig,
  dataDir?: string,
): ResolvedProviderRuntime => {
  const resolvedDataDir = dataDir ?? process.env.SCUTTLE_DATA_DIR ?? defaultServerConfig().dataDir;
  const runtime = materializeProviderRuntime({
    instanceId: config.id,
    kind,
    dataDir: resolvedDataDir,
    env: { ...providerKeyEnv(resolvedDataDir, config.id), ...config.env },
    ...omitUndefined({
      homePath: config.homePath || undefined,
      shadowHomePath: config.shadowHomePath || undefined,
      authMethod: config.authMethod,
    }),
  });

  return { ...runtime, env: withToolPath(runtime.env) };
};

export const startProbe = (
  kind: ProviderKind,
  config: ProviderConfig,
  spec: { readonly setupHint: string; readonly fallbackModels: ReadonlyArray<ProviderModel> },
  options?: ProbeOptions,
) => {
  const base = {
    ...config,
    setupHint: spec.setupHint,
    models: [...spec.fallbackModels],
    checkedAt: new Date().toISOString(),
  };

  const unavailable = (message: string, resolvedPath?: string): ProviderSnapshot => ({
    ...base,
    ...(resolvedPath ? { resolvedPath } : {}),
    status: "unavailable",
    message,
  });

  const buildRuntime = ():
    | { readonly ok: true; readonly runtime: ResolvedProviderRuntime }
    | { readonly ok: false; readonly message: string } => {
    try {
      return { ok: true, runtime: buildProviderRuntime(kind, config, options?.dataDir) };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  };

  return { base, unavailable, buildRuntime };
};

export const runCliProbe = async (
  command: string,
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  timeoutMs = 5_000,
): Promise<{ readonly ok: boolean; readonly stdout: string; readonly stderr: string }> => {
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const target = resolveSpawnTarget(command, args);
    const proc = Bun.spawn([target.command, ...target.args], {
      stdout: "pipe",
      stderr: "pipe",
      env,
      windowsHide: true,
    });
    killTimer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {}
    }, timeoutMs);

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { ok: exitCode === 0, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    return { ok: false, stdout: "", stderr: errorMessage(error) };
  } finally {
    clearTimeout(killTimer);
  }
};

export const startFirstTokenClock = () => {
  const startedMs = Date.now();
  let firstTokenMs: number | undefined;
  return {
    mark: () => {
      firstTokenMs ??= Math.max(0, Date.now() - startedMs);
    },
    result: () => (firstTokenMs !== undefined ? { firstTokenMs } : {}),
  };
};

export const activityStarted = (
  key: string,
  presentation: ToolActivityPresentation,
): HarnessEvent => ({
  kind: "activity.started",
  key,
  activityKind: presentation.activityKind,
  label: presentation.label,
  activeLabel: presentation.activeLabel,
  ...(presentation.detail ? { detail: presentation.detail } : {}),
});
