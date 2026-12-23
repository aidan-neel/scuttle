import type { AntigravityAuthMethod, ProviderConfig, ProviderKind } from "@scuttle/contracts";
import { getBuiltInProviderSpec } from "./catalog.ts";

// On a busy Windows host even --version can take 12s and ACP initialization over 45s.
export const ANTIGRAVITY_STARTUP_MS = 60_000;

const BASE_STRIP_KEYS = [
  "GEMINI_HOME",
  "ELECTRON_RUN_AS_NODE",
  "AGY_ACP_ENABLE_OAUTH",
  "AGY_ACP_FORCE_FILE_STORAGE",
  "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
  "AGY_CLI_DISABLE_AUTO_UPDATE",
  "BROWSER",
  "PYTHONUNBUFFERED",
] as const;
const API_KEY_VARS = ["GEMINI_API_KEY", "GOOGLE_API_KEY"] as const;
const GCP_LOCATION_VARS = ["GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION"] as const;
const GCP_CREDENTIAL_VARS = [
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_QUOTA_PROJECT",
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GCLOUD_PROJECT",
  "CLOUDSDK_CORE_PROJECT",
  "AGY_ACP_CCPA_PROJECT",
] as const;
const GCP_VARS = [...GCP_LOCATION_VARS, ...GCP_CREDENTIAL_VARS];

const STRIP_ALL = new Set<string>([...BASE_STRIP_KEYS, ...API_KEY_VARS, ...GCP_VARS]);
const STRIP_FOR_API_KEY = new Set<string>([...BASE_STRIP_KEYS, ...GCP_VARS]);
const STRIP_FOR_AGENT_PLATFORM = new Set<string>([...BASE_STRIP_KEYS, ...API_KEY_VARS]);
// Scuttle has no project or location setting, so Gemini Enterprise reads them from the environment.
const STRIP_FOR_BUSINESS = new Set<string>([
  ...BASE_STRIP_KEYS,
  ...API_KEY_VARS,
  ...GCP_CREDENTIAL_VARS,
]);

const ANTIGRAVITY_BINARIES = new Set(["agy", "antigravity"]);

export const isAntigravityInstance = (
  config: Pick<ProviderConfig, "kind" | "binaryPath">,
): boolean => {
  if (config.kind === "antigravity") return true;
  const binary = config.binaryPath.split(/[\\/]/).at(-1) ?? "";
  return ANTIGRAVITY_BINARIES.has(binary.toLowerCase().replace(/\.(exe|cmd)$/, ""));
};

const callerLabel = (kind: ProviderKind | null | undefined): string => {
  if (!kind) return "an unidentified caller";
  return getBuiltInProviderSpec(kind).name;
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

export const antigravityAuthStripKeys = (
  authMethod?: AntigravityAuthMethod,
): ReadonlySet<string> => {
  switch (authMethod) {
    case "gemini-api-key":
      return STRIP_FOR_API_KEY;
    case "agent-platform":
      return STRIP_FOR_AGENT_PLATFORM;
    case "oauth-business":
      return STRIP_FOR_BUSINESS;
    case "oauth-personal":
    case undefined:
      return STRIP_ALL;
  }
};

export const antigravityAcpAuthMethod = (
  config: Pick<ProviderConfig, "kind" | "authMethod">,
): AntigravityAuthMethod | undefined =>
  config.kind === "antigravity" ? (config.authMethod ?? "oauth-personal") : undefined;

// `agy acp` skips silent OAuth on `session/new` unless enabled, and probes avoid `authenticate` so they never open a browser.
export const antigravityProbeEnv = (
  config: Pick<ProviderConfig, "kind" | "authMethod">,
  env: Record<string, string>,
): Record<string, string> =>
  antigravityAcpAuthMethod(config) === "oauth-personal"
    ? { ...env, AGY_ACP_ENABLE_OAUTH: "1" }
    : env;
