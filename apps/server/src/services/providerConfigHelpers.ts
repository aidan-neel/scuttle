import { omitUndefined } from "@scuttle/shared/object";
import {
  AcpDistributionKind,
  type AntigravityAuthMethod,
  type ProviderConfig,
  type ProviderSnapshot,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { getBuiltInProviderSpec } from "../providers/catalog.ts";
import { EFFORT_LEVELS, lookupEnum, PROVIDER_KINDS } from "./rowDecoders.ts";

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
  readonly acp_registry_json: string | null;
}

export const SELECT_PROVIDER_COLUMNS =
  "id, kind, name, enabled, binary_path, launch_args, default_model, default_effort, home_path, shadow_home_path, env_json, auth_method, acp_registry_json";

const ANTIGRAVITY_AUTH_METHODS = {
  "oauth-personal": "oauth-personal",
  "gemini-api-key": "gemini-api-key",
  "agent-platform": "agent-platform",
  "oauth-business": "oauth-business",
} as const satisfies Record<AntigravityAuthMethod, AntigravityAuthMethod>;

const decodeEnvJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);
const decodeAcpMetaJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      acpAgentId: Schema.optionalKey(Schema.String),
      acpVersion: Schema.optionalKey(Schema.String),
      acpDistribution: Schema.optionalKey(AcpDistributionKind),
    }),
  ),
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
  const acp = row.acp_registry_json ? decodeAcpMetaJson(row.acp_registry_json) : null;
  const acpVal = acp?._tag === "Some" ? acp.value : undefined;
  return {
    id: ProviderId.make(row.id),
    kind,
    name: row.name,
    enabled: row.enabled === 1,
    binaryPath: row.binary_path,
    launchArgs: row.launch_args,
    isBuiltIn: kind !== "acp-registry" && row.id === kind,
    ...(row.default_model ? { defaultModel: row.default_model } : {}),
    ...(effort !== undefined ? { defaultEffort: effort } : {}),
    ...omitUndefined({
      homePath: row.home_path || undefined,
      shadowHomePath: row.shadow_home_path || undefined,
      env,
    }),
    ...(auth !== undefined ? { authMethod: auth } : {}),
    ...acpVal,
  };
};

export const initialProbingSnapshot = (config: ProviderConfig): ProviderSnapshot => {
  const spec = config.kind === "acp-registry" ? null : getBuiltInProviderSpec(config.kind);
  return {
    ...config,
    status: config.enabled ? "probing" : "disabled",
    setupHint: spec ? spec.setupHint : `Install ${config.name} from the ACP Registry.`,
    models: spec
      ? [...spec.fallbackModels]
      : [{ slug: "default", name: `${config.name} Default`, isDefault: true, efforts: [] }],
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

export const formatLaunchArgs = (args: ReadonlyArray<string>): string =>
  args
    .map((a) => (/[\s'"]/u.test(a) ? JSON.stringify(a) : a))
    .filter(Boolean)
    .join(" ");

export const encodeAcpMeta = (c: ProviderConfig): string | null =>
  c.acpAgentId || c.acpVersion || c.acpDistribution
    ? JSON.stringify({
        acpAgentId: c.acpAgentId,
        acpVersion: c.acpVersion,
        acpDistribution: c.acpDistribution,
      })
    : null;
