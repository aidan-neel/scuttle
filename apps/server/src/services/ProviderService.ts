import { omitUndefined } from "@scuttle/shared/object";
import * as NodePath from "node:path";
import {
  type AcpRegistryAgentSummary,
  type CreateProviderInstanceInput,
  type InstallAcpAgentInput,
  type ProviderConfig,
  type ProviderConfigPatch,
  type ProviderSnapshot,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import {
  type AcpRegistryAgent,
  type AcpRegistryDistributionPreference,
  type AcpRegistryIndex,
  fetchRegistry,
  resolveDistribution,
} from "../providers/acpRegistry.ts";
import { installRegistryAgent } from "../providers/acpRegistryInstall.ts";
import { fetchAcpRegistryIconSvg } from "../providers/acpRegistryIcons.ts";
import { defaultProviderConfigs, getBuiltInProviderSpec } from "../providers/catalog.ts";
import { probeHarnessAdapter } from "../providers/registry.ts";
import * as EventBus from "./EventBus.ts";
import {
  cleanEnvRecord,
  configFields,
  encodeAcpMeta,
  formatLaunchArgs,
  initialProbingSnapshot,
  type ProviderConfigRow,
  resolveOptionalText,
  rowToConfig,
  SELECT_PROVIDER_COLUMNS,
  slugifyProviderId,
} from "./providerConfigHelpers.ts";

class ProviderServiceError extends Schema.TaggedError<ProviderServiceError>()(
  "ProviderServiceError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export interface ProviderServiceOptions {
  readonly registryUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly registryPlatform?: NodeJS.Platform;
  readonly registryArch?: NodeJS.Architecture;
}

const toProviderError = (cause: unknown) =>
  new ProviderServiceError({ detail: cause instanceof Error ? cause.message : String(cause) });
const runRegistryOp = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({ try: fn, catch: toProviderError });

export class ProviderService extends Context.Service<
  ProviderService,
  {
    readonly listSnapshots: () => Effect.Effect<ReadonlyArray<ProviderSnapshot>>;
    readonly getConfig: (id: ProviderId) => Effect.Effect<ProviderConfig, ProviderServiceError>;
    readonly refreshAll: () => Effect.Effect<ReadonlyArray<ProviderSnapshot>>;
    readonly refreshOne: (id: ProviderId) => Effect.Effect<ProviderSnapshot, ProviderServiceError>;
    readonly updateConfig: (
      id: ProviderId,
      patch: ProviderConfigPatch,
    ) => Effect.Effect<ProviderSnapshot, ProviderServiceError>;
    readonly createInstance: (
      input: CreateProviderInstanceInput,
    ) => Effect.Effect<ProviderSnapshot, ProviderServiceError>;
    readonly deleteInstance: (id: ProviderId) => Effect.Effect<void, ProviderServiceError>;
    readonly listAcpRegistry: (options?: {
      readonly refresh?: boolean;
    }) => Effect.Effect<ReadonlyArray<AcpRegistryAgentSummary>, ProviderServiceError>;
    readonly getAcpRegistryIcon: (agentId: string) => Effect.Effect<string | null>;
    readonly installAcpAgent: (
      input: InstallAcpAgentInput,
    ) => Effect.Effect<ProviderSnapshot, ProviderServiceError>;
    readonly upgradeAcpInstance: (
      id: ProviderId,
    ) => Effect.Effect<ProviderSnapshot, ProviderServiceError>;
  }
>()("scuttle/server/ProviderService") {}

const make = (options: ProviderServiceOptions = {}) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const serverConfigOpt = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    const dataDir =
      serverConfigOpt._tag === "Some"
        ? serverConfigOpt.value.dataDir
        : ServerConfig.defaultServerConfig().dataDir;

    const readConfigs = (): ReadonlyArray<ProviderConfig> =>
      db
        .query<ProviderConfigRow, []>(
          `SELECT ${SELECT_PROVIDER_COLUMNS} FROM provider_configs ORDER BY rowid ASC`,
        )
        .all()
        .flatMap((row) => rowToConfig(row) ?? []);

    let configs = readConfigs();
    const existingIds = new Set(configs.map((c) => c.id));
    const missingDefaults = defaultProviderConfigs().filter((c) => !existingIds.has(c.id));
    if (missingDefaults.length > 0) {
      const now = new Date().toISOString();
      db.transaction(() => {
        const insertDefault = db.prepare(
          `INSERT OR IGNORE INTO provider_configs (id, kind, name, enabled, binary_path, launch_args, default_model, default_effort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const c of missingDefaults) {
          insertDefault.run(
            c.id,
            c.kind,
            c.name,
            1,
            c.binaryPath,
            c.launchArgs,
            c.defaultModel ?? null,
            c.defaultEffort ?? null,
            now,
            now,
          );
        }
      })();
      configs = readConfigs();
    }

    const snapshots = new Map<string, ProviderSnapshot>();
    for (const config of configs) snapshots.set(config.id, initialProbingSnapshot(config));

    const allocateUniqueId = (prefix: string, nameOrSlug: string): string => {
      const suffix = slugifyProviderId(nameOrSlug);
      const base =
        suffix === prefix || suffix.startsWith(`${prefix}-`) ? suffix : `${prefix}-${suffix}`;
      const existing = new Set<string>(readConfigs().map((c) => c.id));
      if (!existing.has(base)) return base;
      for (let i = 2; ; i += 1) if (!existing.has(`${base}-${i}`)) return `${base}-${i}`;
    };

    const probeConfig = Effect.fn("ProviderService.probeConfig")(function* (
      config: ProviderConfig,
    ) {
      const snapshot = yield* probeHarnessAdapter(config, { dataDir });
      snapshots.set(config.id, snapshot);
      yield* eventBus.publish({ kind: "provider.updated", provider: snapshot });
      return snapshot;
    });

    const insertAndProbe = (c: ProviderConfig) => {
      const ts = new Date().toISOString();
      db.prepare(
        `INSERT INTO provider_configs (id, kind, name, enabled, binary_path, launch_args, default_model, default_effort, home_path, shadow_home_path, env_json, auth_method, acp_registry_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(c.id, c.kind, ...configFields(c), encodeAcpMeta(c), ts, ts);
      return probeConfig(c);
    };

    const refreshAll = Effect.fn("ProviderService.refreshAll")(function* () {
      return yield* Effect.all(readConfigs().map(probeConfig), { concurrency: "unbounded" });
    });

    const listSnapshots = () =>
      Effect.sync(() => readConfigs().map((c) => snapshots.get(c.id) ?? initialProbingSnapshot(c)));

    const getConfig = Effect.fn("ProviderService.getConfig")(function* (id: ProviderId) {
      const row = db
        .query<ProviderConfigRow, [string]>(
          `SELECT ${SELECT_PROVIDER_COLUMNS} FROM provider_configs WHERE id = ?`,
        )
        .get(id);
      const parsed = row ? rowToConfig(row) : null;
      if (!parsed)
        return yield* new ProviderServiceError({ detail: `Provider "${id}" was not found.` });
      return parsed;
    });

    const refreshOne = Effect.fn("ProviderService.refreshOne")(function* (id: ProviderId) {
      return yield* probeConfig(yield* getConfig(id));
    });

    const updateConfig = Effect.fn("ProviderService.updateConfig")(function* (
      id: ProviderId,
      patch: ProviderConfigPatch,
    ) {
      const cur = yield* getConfig(id);
      const { defaultModel, defaultEffort, homePath, shadowHomePath, env, authMethod, ...base } =
        cur;
      const nextModel =
        patch.defaultModel === null ? undefined : (patch.defaultModel ?? defaultModel);
      const nextEffort =
        patch.defaultEffort === null ? undefined : (patch.defaultEffort ?? defaultEffort);
      const nextHome = resolveOptionalText(patch.homePath, homePath);
      const nextShadow = resolveOptionalText(patch.shadowHomePath, shadowHomePath);
      const nextEnv =
        patch.env === undefined ? env : patch.env === null ? undefined : cleanEnvRecord(patch.env);
      const nextAuth =
        cur.kind !== "antigravity"
          ? undefined
          : patch.authMethod === null
            ? undefined
            : (patch.authMethod ?? authMethod);

      const updated: ProviderConfig = {
        ...base,
        name: patch.name?.trim() || cur.name,
        enabled: patch.enabled ?? cur.enabled,
        binaryPath: patch.binaryPath ?? cur.binaryPath,
        launchArgs: patch.launchArgs ?? cur.launchArgs,
        ...omitUndefined({
          defaultModel: nextModel || undefined,
          defaultEffort: nextEffort,
          homePath: nextHome || undefined,
          shadowHomePath: nextShadow || undefined,
          env: nextEnv,
          authMethod: nextAuth,
        }),
      };
      db.prepare(
        `UPDATE provider_configs SET name = ?, enabled = ?, binary_path = ?, launch_args = ?, default_model = ?, default_effort = ?, home_path = ?, shadow_home_path = ?, env_json = ?, auth_method = ?, updated_at = ? WHERE id = ?`,
      ).run(...configFields(updated), new Date().toISOString(), id);
      return yield* probeConfig(updated);
    });

    const createInstance = Effect.fn("ProviderService.createInstance")(function* (
      input: CreateProviderInstanceInput,
    ) {
      const name = input.name.trim();
      if (!name)
        return yield* new ProviderServiceError({ detail: "Provider instance name is required." });
      const explicitId = input.id?.trim();
      let id: string;
      if (explicitId) {
        id = slugifyProviderId(explicitId);
        if (readConfigs().some((c) => c.id === id))
          return yield* new ProviderServiceError({
            detail: `Provider instance "${id}" already exists.`,
          });
      } else {
        const prefix =
          input.kind === "acp-registry"
            ? input.acpAgentId
              ? `acp-${slugifyProviderId(input.acpAgentId)}`
              : "acp"
            : input.kind;
        id = allocateUniqueId(prefix, name);
      }
      const explicitHome = input.homePath?.trim();
      const shadowHomePath =
        input.shadowHomePath?.trim() ||
        (input.kind === "claude" && explicitHome
          ? undefined
          : NodePath.join(dataDir, "providers", input.kind, id, "shadow"));
      const env = cleanEnvRecord(input.env);
      const spec = input.kind === "acp-registry" ? undefined : getBuiltInProviderSpec(input.kind);
      const defModel = spec?.fallbackModels[0];
      return yield* insertAndProbe({
        id: ProviderId.make(id),
        kind: input.kind,
        name,
        enabled: true,
        binaryPath: input.binaryPath?.trim() ?? "",
        launchArgs: input.launchArgs?.trim() ?? "",
        isBuiltIn: false,
        ...(defModel ? { defaultModel: defModel.slug } : {}),
        ...omitUndefined({
          defaultEffort: defModel?.defaultEffort,
          homePath: explicitHome || undefined,
          shadowHomePath: shadowHomePath || undefined,
          env,
        }),
        ...(input.kind === "antigravity" && input.authMethod
          ? { authMethod: input.authMethod }
          : {}),
        ...(input.acpAgentId?.trim() ? { acpAgentId: input.acpAgentId.trim() } : {}),
      });
    });

    const deleteInstance = Effect.fn("ProviderService.deleteInstance")(function* (id: ProviderId) {
      const cur = yield* getConfig(id);
      if (cur.isBuiltIn || (cur.kind !== "acp-registry" && cur.id === cur.kind))
        return yield* new ProviderServiceError({
          detail: `Built-in provider "${id}" cannot be deleted.`,
        });
      db.prepare("DELETE FROM provider_configs WHERE id = ?").run(id);
      snapshots.delete(id);
    });

    const fetchRegistryIndex = (forceRefresh?: boolean) =>
      runRegistryOp(() =>
        fetchRegistry({ dataDir, ...options, ...(forceRefresh ? { forceRefresh: true } : {}) }),
      );

    const installAgent = (agent: AcpRegistryAgent, preference: AcpRegistryDistributionPreference) =>
      runRegistryOp(() =>
        installRegistryAgent({
          agent,
          dataDir,
          preference,
          ...omitUndefined({
            fetchFn: options.fetchFn,
            platform: options.registryPlatform,
            arch: options.registryArch,
          }),
        }),
      );

    const registrySummariesCache = new WeakMap<
      AcpRegistryIndex,
      ReadonlyArray<Omit<AcpRegistryAgentSummary, "installed" | "installedInstanceId">>
    >();

    const baseRegistrySummaries = (index: AcpRegistryIndex) => {
      const cached = registrySummariesCache.get(index);
      if (cached !== undefined) return cached;
      const built = index.agents.map((agent) => {
        const distributions = (["binary", "npx", "uvx"] as const).filter(
          (k) =>
            resolveDistribution(agent, k, options.registryPlatform, options.registryArch) !==
            undefined,
        );
        return {
          id: agent.id,
          name: agent.name,
          version: agent.version,
          description: agent.description,
          ...omitUndefined({
            icon: agent.icon || undefined,
            website: agent.website || undefined,
            repository: agent.repository || undefined,
          }),
          distributions,
        };
      });
      registrySummariesCache.set(index, built);
      return built;
    };

    const listAcpRegistry = Effect.fn("ProviderService.listAcpRegistry")(function* (listOptions?: {
      readonly refresh?: boolean;
    }) {
      const index = yield* fetchRegistryIndex(listOptions?.refresh);
      const installed = new Map<string, ProviderConfig>();
      for (const c of readConfigs()) {
        if (c.kind === "acp-registry" && c.acpAgentId && !installed.has(c.acpAgentId))
          installed.set(c.acpAgentId, c);
      }
      return baseRegistrySummaries(index).map((summary): AcpRegistryAgentSummary => {
        const match = installed.get(summary.id);
        return {
          ...summary,
          installed: match !== undefined,
          ...(match ? { installedInstanceId: match.id } : {}),
        };
      });
    });

    const getAcpRegistryIcon = Effect.fn("ProviderService.getAcpRegistryIcon")((agentId: string) =>
      Effect.promise(() =>
        fetchAcpRegistryIconSvg({
          agentId,
          dataDir,
          ...omitUndefined({
            registryUrl: options.registryUrl || undefined,
            fetchFn: options.fetchFn,
          }),
        }),
      ),
    );

    const installAcpAgent = Effect.fn("ProviderService.installAcpAgent")(function* (
      input: InstallAcpAgentInput,
    ) {
      const agentId = input.agentId.trim();
      const targetAgent =
        (yield* fetchRegistryIndex(false)).agentsById.get(agentId) ??
        (yield* fetchRegistryIndex(true)).agentsById.get(agentId);
      if (!targetAgent)
        return yield* new ProviderServiceError({
          detail: `ACP Registry agent "${agentId}" was not found.`,
        });
      const installed = yield* installAgent(targetAgent, input.distribution ?? "auto");
      const id = allocateUniqueId(
        "acp",
        input.name?.trim() ? `${targetAgent.id}-${input.name}` : targetAgent.id,
      );
      const shadowHomePath =
        input.shadowHomePath?.trim() ||
        NodePath.join(dataDir, "providers", "acp-registry", id, "shadow");
      const env = cleanEnvRecord({ ...installed.env, ...input.env });
      return yield* insertAndProbe({
        id: ProviderId.make(id),
        kind: "acp-registry",
        name: input.name?.trim() || targetAgent.name,
        enabled: true,
        binaryPath: installed.command,
        launchArgs: formatLaunchArgs(installed.args),
        isBuiltIn: false,
        shadowHomePath,
        ...omitUndefined({ env }),
        acpAgentId: targetAgent.id,
        acpVersion: installed.version,
        acpDistribution: installed.distributionKind,
      });
    });

    const upgradeAcpInstance = Effect.fn("ProviderService.upgradeAcpInstance")(function* (
      id: ProviderId,
    ) {
      const cur = yield* getConfig(id);
      if (cur.kind !== "acp-registry" || !cur.acpAgentId) {
        return yield* new ProviderServiceError({
          detail: `Provider "${id}" is not an ACP Registry agent.`,
        });
      }
      const targetAgent = (yield* fetchRegistryIndex(true)).agentsById.get(cur.acpAgentId);
      if (!targetAgent) {
        return yield* new ProviderServiceError({
          detail: `ACP Registry agent "${cur.acpAgentId}" was not found.`,
        });
      }
      const installed = yield* installAgent(targetAgent, cur.acpDistribution ?? "auto");
      const mergedEnv = cleanEnvRecord({ ...cur.env, ...installed.env });
      const updated: ProviderConfig = {
        ...cur,
        binaryPath: installed.command,
        launchArgs: formatLaunchArgs(installed.args),
        ...omitUndefined({ env: mergedEnv }),
        acpVersion: installed.version,
        acpDistribution: installed.distributionKind,
      };
      db.prepare(
        `UPDATE provider_configs SET name = ?, enabled = ?, binary_path = ?, launch_args = ?, default_model = ?, default_effort = ?, home_path = ?, shadow_home_path = ?, env_json = ?, auth_method = ?, acp_registry_json = ?, updated_at = ? WHERE id = ?`,
      ).run(...configFields(updated), encodeAcpMeta(updated), new Date().toISOString(), id);
      return yield* probeConfig(updated);
    });

    if (process.env.NODE_ENV !== "test" && process.env.SCUTTLE_DISABLE_STARTUP_PROBES !== "1") {
      yield* Effect.forkScoped(refreshAll());
    }
    return ProviderService.of({
      listSnapshots,
      getConfig,
      refreshAll,
      refreshOne,
      updateConfig,
      createInstance,
      deleteInstance,
      listAcpRegistry,
      getAcpRegistryIcon,
      installAcpAgent,
      upgradeAcpInstance,
    });
  });

export const makeLayer = (options?: ProviderServiceOptions) =>
  Layer.effect(ProviderService, make(options));
export const layer = makeLayer();
