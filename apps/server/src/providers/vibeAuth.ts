import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ProviderModel } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { asString, isObject } from "./guards.ts";

const VIBE_HOME_VAR = "VIBE_HOME";
const MISTRAL_KEY_VAR = "MISTRAL_API_KEY";

export interface VibeAuthState {
  readonly signedIn: boolean;
  readonly apiKey?: string;
}

const expandHome = (value: string, userHome: string): string => {
  if (value === "~") return userHome;
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return NodePath.join(userHome, value.slice(2));
  }

  return value;
};

const userHomeFrom = (env: Readonly<Record<string, string | undefined>>): string =>
  env.HOME?.trim() || env.USERPROFILE?.trim() || NodeOS.homedir();

export const resolveVibeHome = (
  env: Readonly<Record<string, string | undefined>>,
  effectiveHomePath?: string,
): string => {
  const userHome = userHomeFrom(env);
  const configured = env[VIBE_HOME_VAR]?.trim();
  if (configured) return NodePath.resolve(expandHome(configured, userHome));
  if (effectiveHomePath?.trim()) return NodePath.resolve(expandHome(effectiveHomePath, userHome));

  return NodePath.join(userHome, ".vibe");
};

const parseValue = (raw: string): string => {
  const trimmed = raw.trim();
  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    const end = trimmed.indexOf(quote, 1);
    return end > 0 ? trimmed.slice(1, end) : trimmed.slice(1);
  }

  return trimmed.replace(/\s+#.*$/u, "").trim();
};

export const parseVibeEnvFile = (content: string): Record<string, string> => {
  const values: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const assignment = line.startsWith("export ") ? line.slice(7).trim() : line;
    const equals = assignment.indexOf("=");
    if (equals <= 0) continue;
    const key = assignment.slice(0, equals).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) continue;
    const value = parseValue(assignment.slice(equals + 1));
    if (value) values[key] = value;
  }

  return values;
};

const readText = (path: string): string | undefined => {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

const matchesIn = (content: string, pattern: RegExp): ReadonlyArray<string> =>
  [...content.matchAll(pattern)]
    .map((match) => match[1]?.trim() ?? "")
    .filter((value) => value.length > 0);

interface ConfigAuth {
  readonly configured: boolean;
  readonly apiKey?: string;
}

const readConfigAuth = (
  content: string,
  env: Readonly<Record<string, string>>,
  envFile: Readonly<Record<string, string>>,
): ConfigAuth => {
  const inlineEnvKey = /(?:^|\n)\s*MISTRAL_API_KEY\s*=\s*["']?([^"'\s#]+)["']?/u.exec(content)?.[1];
  const literalKeys = matchesIn(content, /(?:^|\n)\s*api_key\s*=\s*["']([^"']+)["']/gu);
  const envVarNames = matchesIn(
    content,
    /(?:^|\n)\s*api_key_env_var\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/gu,
  );
  const referencedKey = envVarNames.some((name) => Boolean((envFile[name] ?? env[name])?.trim()));
  const hasCredentialCommand = /(?:^|\n)\s*credential_command\s*=/u.test(content);
  const hasModelPreset = /(?:^|\n)\s*\[\[(?:models|providers)\]\]/u.test(content);
  const hasActiveModel = /(?:^|\n)\s*active_model\s*=\s*["'][^"']+["']/u.test(content);
  const hasSettings = content
    .split(/\r?\n/u)
    .some((line) => line.trim().length > 0 && !line.trim().startsWith("#"));
  const configured =
    hasSettings ||
    Boolean(inlineEnvKey) ||
    literalKeys.length > 0 ||
    referencedKey ||
    hasCredentialCommand ||
    hasModelPreset ||
    hasActiveModel;
  const apiKey = inlineEnvKey?.trim() || literalKeys[0];

  return { configured, ...(apiKey ? { apiKey } : {}) };
};

export const detectVibeAuth = (input: {
  readonly env: Readonly<Record<string, string>>;
  readonly vibeHome: string;
}): VibeAuthState => {
  const envKey = input.env[MISTRAL_KEY_VAR]?.trim();
  const envContent = readText(NodePath.join(input.vibeHome, ".env"));
  const envFile = envContent ? parseVibeEnvFile(envContent) : {};
  const fileKey = envFile[MISTRAL_KEY_VAR]?.trim();
  const configContent = readText(NodePath.join(input.vibeHome, "config.toml"));
  const config = configContent ? readConfigAuth(configContent, input.env, envFile) : null;
  const hasFileKey = Object.entries(envFile).some(
    ([key, value]) => key.endsWith("_API_KEY") && value.trim().length > 0,
  );
  const apiKey = envKey || fileKey || config?.apiKey;
  const signedIn = Boolean(apiKey || config?.configured || hasFileKey);

  return signedIn ? { signedIn: true, ...(apiKey ? { apiKey } : {}) } : { signedIn: false };
};

const decodeModels = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

export const fetchMistralModels = async (
  apiKey: string,
  fetchFn: typeof fetch = globalThis.fetch,
  timeoutMs = 5_000,
): Promise<ReadonlyArray<ProviderModel>> => {
  try {
    const response = await fetchFn("https://api.mistral.ai/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return [];
    }
    const decoded = decodeModels(await response.text());
    if (decoded._tag === "None") return [];
    const rows = decoded.value.data;
    if (!Array.isArray(rows)) return [];
    const models = new Map<string, ProviderModel>();
    for (const entry of rows) {
      if (!isObject(entry)) continue;
      const slug = (asString(entry.id) ?? asString(entry.name))?.trim();
      if (!slug) continue;
      const capabilities = isObject(entry.capabilities) ? entry.capabilities : undefined;
      if (capabilities?.completion_chat === false) continue;
      const name = asString(entry.name) ?? slug;
      models.set(slug, { slug, name, efforts: [], isDefault: false });
    }

    return [...models.values()];
  } catch {
    return [];
  }
};

export const mergeVibeModels = (
  fallback: ReadonlyArray<ProviderModel>,
  discovered: ReadonlyArray<ProviderModel>,
): ReadonlyArray<ProviderModel> => {
  const seen = new Set(fallback.map((model) => model.slug));
  const merged = [...fallback];
  for (const model of discovered) {
    if (seen.has(model.slug)) continue;
    seen.add(model.slug);
    merged.push(model);
  }

  return merged;
};
