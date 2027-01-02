import type { Database } from "bun:sqlite";
import { omitUndefined } from "@scuttle/shared/object";
import type { ProviderConfig, ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { getBuiltInProviderSpec } from "../providers/catalog.ts";
import {
  ANTIGRAVITY_AUTH_METHODS,
  EFFORT_LEVELS,
  lookupEnum,
  PROVIDER_KINDS,
} from "./rowDecoders.ts";

export interface ProviderConfigRow {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly enabled: number;
  readonly binary_path: string;
  readonly launch_args: string;
  readonly default_model: string | null;
  readonly default_effort: string | null;
  readonly home_path: string | null;
  readonly shadow_home_path: string | null;
  readonly env_json: string | null;
  readonly auth_method: string | null;
}

export const SELECT_PROVIDER_COLUMNS =
  "id, kind, name, enabled, binary_path, launch_args, default_model, default_effort, home_path, shadow_home_path, env_json, auth_method";

const decodeEnvJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);

export const configFields = (c: ProviderConfig) => [
  c.name,
  c.enabled ? 1 : 0,
  c.binaryPath,
  c.launchArgs,
  c.defaultModel ?? null,
  c.defaultEffort ?? null,
  c.homePath ?? null,
  c.shadowHomePath ?? null,
  c.env ? JSON.stringify(c.env) : null,
  c.authMethod ?? null,
];

export const cleanEnvRecord = (env: Readonly<Record<string, string>> | undefined | null) => {
  if (!env) return undefined;
  const cleaned = Object.fromEntries(
    Object.entries(env).flatMap(([k, v]) => (k.trim() ? [[k.trim(), v]] : [])),
  );
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
};

export const resolveOptionalText = (
  patch: string | null | undefined,
  current: string | undefined,
) => (patch === undefined ? current : patch === null ? undefined : patch.trim() || undefined);

export const rowToConfig = (row: ProviderConfigRow): ProviderConfig | null => {
  const kind = lookupEnum(PROVIDER_KINDS, row.kind);
  if (kind === undefined) return null;
  const effort = lookupEnum(EFFORT_LEVELS, row.default_effort);
  const envOpt = row.env_json ? decodeEnvJson(row.env_json) : null;
  const env = envOpt?._tag === "Some" ? cleanEnvRecord(envOpt.value) : undefined;
  const auth = lookupEnum(ANTIGRAVITY_AUTH_METHODS, row.auth_method);
  return {
    id: ProviderId.make(row.id),
    kind,
    name: row.name,
    enabled: row.enabled === 1,
    binaryPath: row.binary_path,
    launchArgs: row.launch_args,
    isBuiltIn: row.id === kind,
    ...(row.default_model ? { defaultModel: row.default_model } : {}),
    ...(effort !== undefined ? { defaultEffort: effort } : {}),
    ...omitUndefined({
      homePath: row.home_path || undefined,
      shadowHomePath: row.shadow_home_path || undefined,
      env,
    }),
    ...(auth !== undefined ? { authMethod: auth } : {}),
  };
};

export const readProviderConfigs = (db: Database): ReadonlyArray<ProviderConfig> =>
  db
    .query<ProviderConfigRow, []>(
      `SELECT ${SELECT_PROVIDER_COLUMNS} FROM provider_configs ORDER BY rowid ASC`,
    )
    .all()
    .flatMap((row) => rowToConfig(row) ?? []);

export const initialProbingSnapshot = (config: ProviderConfig): ProviderSnapshot => {
  const spec = getBuiltInProviderSpec(config.kind);
  return {
    ...config,
    status: config.enabled ? "probing" : "disabled",
    setupHint: spec.setupHint,
    models: [...spec.fallbackModels],
    checkedAt: new Date().toISOString(),
  };
};

export const slugifyProviderId = (value: string): string => {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^[-_.]+|[-_.]+$/gu, "");
  return cleaned.length > 0 ? cleaned : "account";
};
