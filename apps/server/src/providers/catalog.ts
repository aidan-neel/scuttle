import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { EffortLevel, ProviderConfig, ProviderKind, ProviderModel } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { toolPath, type ToolPathOptions } from "./shellPath.ts";

interface BuiltInProviderSpec {
  readonly id: ProviderId;
  readonly kind: ProviderKind;
  readonly name: string;
  readonly defaultBinary: string;
  readonly setupHint: string;
  readonly fallbackModels: ReadonlyArray<ProviderModel>;
}

const STANDARD_EFFORTS: ReadonlyArray<EffortLevel> = ["low", "medium", "high"];
export const ALL_EFFORT_LEVELS: ReadonlyArray<EffortLevel> = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];
const CODEX_EFFORTS: ReadonlyArray<EffortLevel> = ["low", "medium", "high", "xhigh"];
export const MUSE_EFFORTS = { efforts: [...ALL_EFFORT_LEVELS], defaultEffort: "high" } as const;

const claudeModel = (
  slug: string,
  name: string,
  efforts: ReadonlyArray<EffortLevel> = ALL_EFFORT_LEVELS,
  defaultEffort: EffortLevel = "high",
): ProviderModel => ({
  slug,
  name: `Claude ${name}`,
  efforts,
  ...(efforts.length ? { defaultEffort } : {}),
});

const BUILT_IN_PROVIDERS: ReadonlyArray<BuiltInProviderSpec> = [
  {
    id: ProviderId.make("claude"),
    kind: "claude",
    name: "Claude Code",
    defaultBinary: "claude",
    setupHint: "Install Claude Code (`npm i -g @anthropic-ai/claude-code`) and run `claude login`.",
    fallbackModels: [
      { ...claudeModel("claude-opus-5-5", "Opus 5.5"), isDefault: true },
      claudeModel("claude-opus-5-6", "Opus 5.6"),
      claudeModel("claude-sonnet-5-6", "Sonnet 5.6"),
      claudeModel("claude-sonnet-5-5", "Sonnet 5.5"),
      claudeModel("claude-haiku-5-5", "Haiku 5.5", STANDARD_EFFORTS, "medium"),
      claudeModel("claude-fable-5-2", "Fable 5.2"),
      claudeModel("claude-fable-5-1", "Fable 5.1"),
      claudeModel("claude-haiku-4-5-20251001", "Haiku 4.5", []),
      claudeModel("claude-sonnet-5", "Sonnet 5"),
      claudeModel("claude-opus-5", "Opus 5"),
      claudeModel("claude-fable-5", "Fable 5"),
      claudeModel("claude-opus-4-8", "Opus 4.8"),
      claudeModel("claude-opus-4-7", "Opus 4.7"),
      claudeModel("claude-opus-4-6", "Opus 4.6", [...STANDARD_EFFORTS, "max"]),
    ],
  },
  {
    id: ProviderId.make("codex"),
    kind: "codex",
    name: "Codex",
    defaultBinary: "codex",
    setupHint: "Install Codex CLI (`npm i -g @openai/codex`) and run `codex login`.",
    fallbackModels: [
      {
        slug: "gpt-6.1-sol",
        name: "GPT-6.1 Sol",
        isDefault: true,
        efforts: [...CODEX_EFFORTS],
        defaultEffort: "high",
      },
      {
        slug: "gpt-6-astra",
        name: "GPT-6 Astra",
        efforts: [...CODEX_EFFORTS],
        defaultEffort: "high",
      },
      {
        slug: "gpt-6-luna",
        name: "GPT-6 Luna",
        efforts: [...CODEX_EFFORTS],
        defaultEffort: "medium",
      },
      {
        slug: "gpt-5.4-mini",
        name: "GPT-5.4 Mini",
        efforts: [...STANDARD_EFFORTS],
        defaultEffort: "medium",
      },
    ],
  },
  {
    id: ProviderId.make("antigravity"),
    kind: "antigravity",
    name: "Antigravity",
    defaultBinary: "agy",
    setupHint: "Install Antigravity CLI (`agy`) and sign in with your Google account.",
    fallbackModels: [
      {
        slug: "gemini-4-carbon",
        name: "Gemini 4 Carbon",
        isDefault: true,
        efforts: [...STANDARD_EFFORTS],
        defaultEffort: "high",
      },
      {
        slug: "gemini-4-argon",
        name: "Gemini 4 Argon",
        efforts: [...STANDARD_EFFORTS],
        defaultEffort: "high",
      },
      {
        slug: "gemini-3.8-flash",
        name: "Gemini 3.8 Flash",
        efforts: [...STANDARD_EFFORTS],
        defaultEffort: "medium",
      },
    ],
  },
  {
    id: ProviderId.make("opencode"),
    kind: "opencode",
    name: "OpenCode",
    defaultBinary: "opencode",
    setupHint:
      "Install OpenCode (`curl -fsSL https://opencode.ai/install | bash`) and configure a provider.",
    fallbackModels: [
      {
        slug: "default",
        name: "OpenCode Default",
        isDefault: true,
        efforts: [],
      },
    ],
  },
  {
    id: ProviderId.make("muse"),
    kind: "muse",
    name: "Muse Code",
    defaultBinary: "muse",
    setupHint: "Install Muse Code (`muse`) and run `muse login` or set META_API_KEY.",
    fallbackModels: [
      { slug: "muse-ember-1.1", name: "muse-ember-1.1", isDefault: true, ...MUSE_EFFORTS },
      { slug: "muse-wonder-1.0", name: "muse-wonder-1.0", ...MUSE_EFFORTS },
      { slug: "muse-spark-1.3", name: "muse-spark-1.3", ...MUSE_EFFORTS },
    ],
  },
  {
    id: ProviderId.make("copilot"),
    kind: "copilot",
    name: "GitHub Copilot",
    defaultBinary: "copilot",
    setupHint: "Install GitHub Copilot CLI (`npm i -g @github/copilot`) and run `copilot login`.",
    fallbackModels: [
      {
        slug: "default",
        name: "Copilot Default",
        isDefault: true,
        efforts: [],
      },
    ],
  },
  {
    id: ProviderId.make("devin"),
    kind: "devin",
    name: "Devin",
    defaultBinary: "devin",
    setupHint:
      "Install Devin CLI (`curl -fsSL https://cli.devin.ai/install.sh | bash` on macOS/Linux or `irm https://static.devin.ai/cli/setup.ps1 | iex` on Windows) and run `devin auth login`.",
    fallbackModels: [
      { slug: "swe", name: "SWE", isDefault: true, efforts: [] },
      { slug: "opus", name: "Claude Opus", efforts: [] },
      { slug: "sonnet", name: "Claude Sonnet", efforts: [] },
      { slug: "codex", name: "OpenAI Codex", efforts: [] },
      { slug: "gemini", name: "Google Gemini", efforts: [] },
      { slug: "swe-1-6-fast", name: "SWE 1.6 Fast", efforts: [] },
    ],
  },
  {
    id: ProviderId.make("mistral-vibe"),
    kind: "mistral-vibe",
    name: "Mistral Vibe",
    defaultBinary: "vibe",
    setupHint:
      "Install Mistral Vibe (`uv tool install mistral-vibe` or `curl -LsSf https://mistral.ai/vibe/install.sh | bash`) and run `vibe --setup` or set MISTRAL_API_KEY.",
    fallbackModels: [
      { slug: "devstral-2512", name: "Devstral 2", isDefault: true, efforts: [] },
      { slug: "labs-devstral-small-2512", name: "Devstral Small 2", efforts: [] },
      { slug: "mistral-large-latest", name: "Mistral Large", efforts: [] },
    ],
  },
  {
    id: ProviderId.make("cursor"),
    kind: "cursor",
    name: "Grok Build",
    defaultBinary: "grok",
    setupHint:
      "Install Grok Build (`curl -fsSL https://x.ai/cli/install.sh | bash`) and run `grok login` or set XAI_API_KEY.",
    fallbackModels: [
      { slug: "grok-4.7", name: "Grok 4.7", isDefault: true, efforts: [] },
      { slug: "grok-code-fast-1", name: "Grok Code Fast 1", efforts: [] },
    ],
  },
];

export const getBuiltInProviderSpec = (kind: ProviderKind): BuiltInProviderSpec => {
  const spec = BUILT_IN_PROVIDERS.find((entry) => entry.kind === kind);
  if (!spec) {
    throw new Error(`Unknown provider kind: ${kind}`);
  }
  return spec;
};

export const defaultProviderConfigs = (): ReadonlyArray<ProviderConfig> =>
  BUILT_IN_PROVIDERS.map((spec) => ({
    id: spec.id,
    kind: spec.kind,
    name: spec.name,
    enabled: true,
    binaryPath: "",
    launchArgs: "",
    ...(spec.fallbackModels[0] ? { defaultModel: spec.fallbackModels[0].slug } : {}),
    ...(spec.fallbackModels[0]?.defaultEffort
      ? { defaultEffort: spec.fallbackModels[0].defaultEffort }
      : {}),
  }));

export const expandHome = (rawPath: string): string => {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return NodeOS.homedir();
  if (trimmed.startsWith("~/")) return NodePath.join(NodeOS.homedir(), trimmed.slice(2));
  return trimmed;
};

const isExecutableFile = (path: string): boolean => {
  try {
    NodeFS.accessSync(path, NodeFS.constants.X_OK);

    return NodeFS.statSync(path).isFile();
  } catch {
    return false;
  }
};

export const resolveExecutable = (
  configuredBinary: string,
  defaultBinary: string,
  options: ToolPathOptions & { readonly env?: Readonly<Record<string, string | undefined>> } = {},
): string | undefined => {
  const candidate = expandHome(configuredBinary) || defaultBinary;
  if (candidate.includes("/") || candidate.includes("\\")) {
    return isExecutableFile(candidate) ? candidate : undefined;
  }

  const searchPath = toolPath(options.env ?? process.env, options);

  const resolved = Bun.which(candidate, { PATH: searchPath });
  if (resolved || configuredBinary.trim() || defaultBinary !== "grok") return resolved ?? undefined;

  return (
    Bun.which("cursor-agent", { PATH: searchPath }) ??
    Bun.which("agent", { PATH: searchPath }) ??
    undefined
  );
};

export const cursorAlias = (path: string | undefined) =>
  path?.match(/(?:^|[\\/])(cursor-agent|agent)(?:\.exe|\.cmd|\.bat)?$/i)?.[1];

export const tokenizeLaunchArgs = (raw: string): ReadonlyArray<string> => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) args.push(current);
  return args;
};

export const parseVersionNumber = (text: string): string | undefined => {
  const match = /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/.exec(text);
  return match?.[1];
};
