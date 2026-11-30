import type { Database } from "bun:sqlite";
import { AntigravityAuthMethod, type ProviderConfig, type ProviderKind } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { getBuiltInProviderSpec } from "./catalog.ts";

const decodeAuthMethod = Schema.decodeUnknownOption(AntigravityAuthMethod);

const BASE_STRIP_KEYS = ["GEMINI_HOME", "ELECTRON_RUN_AS_NODE"] as const;
const API_KEY_VARS = ["GEMINI_API_KEY", "GOOGLE_API_KEY"] as const;
const GCP_VARS = [
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GCLOUD_PROJECT",
  "CLOUDSDK_CORE_PROJECT",
] as const;

const STRIP_ALL = new Set<string>([...BASE_STRIP_KEYS, ...API_KEY_VARS, ...GCP_VARS]);
const STRIP_FOR_API_KEY = new Set<string>([...BASE_STRIP_KEYS, ...GCP_VARS]);
const STRIP_FOR_AGENT_PLATFORM = new Set<string>([...BASE_STRIP_KEYS, ...API_KEY_VARS]);

export const effectiveAntigravityAuthMethod = (
  config: Pick<ProviderConfig, "authMethod">,
): AntigravityAuthMethod => config.authMethod ?? "oauth-personal";

export const allowsUnattendedAntigravity = (
  config: Pick<ProviderConfig, "kind" | "authMethod">,
): boolean =>
  config.kind !== "antigravity" || effectiveAntigravityAuthMethod(config) !== "oauth-personal";

const ANTIGRAVITY_BINARIES = new Set(["agy", "antigravity"]);

export const isAntigravityInstance = (
  config: Pick<ProviderConfig, "kind" | "binaryPath" | "acpAgentId">,
): boolean => {
  if (config.kind === "antigravity") return true;
  const binary = config.binaryPath.split(/[\\/]/).at(-1) ?? "";
  return (
    ANTIGRAVITY_BINARIES.has(binary.toLowerCase().replace(/\.(exe|cmd)$/, "")) ||
    config.acpAgentId?.toLowerCase().includes("antigravity") === true
  );
};

const callerLabel = (kind: ProviderKind | null | undefined): string => {
  if (!kind) return "an unidentified caller";
  return kind === "acp-registry" ? "an ACP Registry agent" : getBuiltInProviderSpec(kind).name;
};

export const checkAntigravityOrchestrationPolicy = (input: {
  readonly callerProviderKind: ProviderKind | null | undefined;
  readonly targetProviderKind: ProviderKind;
  readonly actionLabel: string;
}): string | null => {
  if (input.targetProviderKind !== "antigravity") return null;
  if (input.callerProviderKind === "antigravity") return null;
  return `Blocked ${input.actionLabel} from ${callerLabel(input.callerProviderKind)}. Under the Antigravity Terms of Service, Antigravity models may only be controlled by Antigravity itself, never by Claude, Codex, or other providers, including via ACP. Choose a non-Antigravity provider, or start this from an Antigravity thread.`;
};

export const antigravityAutomationBlockReason = (
  config: Pick<ProviderConfig, "kind" | "name" | "authMethod">,
  featureLabel: string,
): string | null => {
  if (allowsUnattendedAntigravity(config)) return null;
  return `Antigravity "${config.name}" uses consumer Google OAuth (oauth-personal), which Google's Terms of Service restrict to interactive human-driven sessions. Switch its auth method to Gemini API Key (gemini-api-key), Vertex AI (agent-platform), or Gemini Enterprise (oauth-business) in Settings > Providers to use it for ${featureLabel}.`;
};

export const checkAntigravityAutomationByProviderId = (
  db: Database,
  providerId: string,
  providerKind: ProviderKind,
  featureLabel: string,
): string | null => {
  if (providerKind !== "antigravity") return null;
  let row: {
    readonly kind: string;
    readonly name: string;
    readonly auth_method: string | null;
  } | null = null;
  try {
    row = db
      .query<
        { readonly kind: string; readonly name: string; readonly auth_method: string | null },
        [string]
      >("SELECT kind, name, auth_method FROM provider_configs WHERE id = ?")
      .get(providerId);
  } catch {
    row = null;
  }
  const decoded = row?.auth_method ? decodeAuthMethod(row.auth_method) : null;
  const authMethod = decoded?._tag === "Some" ? decoded.value : undefined;
  return antigravityAutomationBlockReason(
    {
      kind: "antigravity",
      name: row?.name ?? providerId,
      ...(authMethod ? { authMethod } : {}),
    },
    featureLabel,
  );
};

export const antigravityAuthStripKeys = (
  authMethod?: AntigravityAuthMethod,
): ReadonlySet<string> => {
  switch (authMethod) {
    case "gemini-api-key":
      return STRIP_FOR_API_KEY;
    case "agent-platform":
      return STRIP_FOR_AGENT_PLATFORM;
    case "oauth-personal":
    case "oauth-business":
    case undefined:
      return STRIP_ALL;
  }
};

export const explicitAcpAuthMethod = (
  config: Pick<ProviderConfig, "kind" | "authMethod">,
): Exclude<AntigravityAuthMethod, "oauth-personal"> | undefined => {
  if (config.kind !== "antigravity") return undefined;
  const method = config.authMethod;
  return method && method !== "oauth-personal" ? method : undefined;
};
