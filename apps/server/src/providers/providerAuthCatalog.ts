import type {
  AntigravityAuthMethod,
  ProviderApiKeySummary,
  ProviderAuthCapabilities,
  ProviderAuthStatus,
  ProviderKind,
  ProviderSnapshot,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { redactSecrets, safeErrorLine, stripAnsi } from "./loginOutput.ts";

export type ApiKeySink =
  | { readonly kind: "env"; readonly name: string; readonly authMethod?: AntigravityAuthMethod }
  | { readonly kind: "cli"; readonly args: ReadonlyArray<string> };

export interface ApiKeyRuntime {
  readonly sink: ApiKeySink;
  readonly format: RegExp;
  readonly formatHint: string;
  readonly vendor: string;
  readonly host: string;
  readonly rejectStatuses: ReadonlyArray<number>;
  readonly rejectPrefix?: { readonly prefix: string; readonly message: string };
  readonly verify: (apiKey: string) => {
    readonly url: string;
    readonly headers: Record<string, string>;
  };
}

export interface AuthRuntimeSpec {
  readonly loginArgs: ReadonlyArray<string> | null;
  readonly remoteLoginArgs?: ReadonlyArray<string>;
  readonly signOutArgs: ReadonlyArray<string> | null;
  readonly statusCheck: {
    readonly args: ReadonlyArray<string>;
    readonly isSignedIn: (output: string) => boolean;
  } | null;
  readonly accountHint: {
    readonly args: ReadonlyArray<string>;
    readonly parse: (output: string) => string | null;
  } | null;
  readonly apiKey: ApiKeyRuntime | null;
}

interface CatalogEntry {
  readonly capabilities: ProviderAuthCapabilities;
  readonly runtime: AuthRuntimeSpec;
}

const MAX_HINT_LENGTH = 80;

const findEmail = (value: unknown, depth = 0): string | null => {
  if (typeof value !== "object" || value === null || depth > 3) return null;
  for (const [key, entry] of Object.entries(value)) {
    if (/^(email|emailAddress)$/i.test(key) && typeof entry === "string" && entry.includes("@"))
      return entry.length <= 120 ? entry : null;
  }
  for (const entry of Object.values(value)) {
    const nested = findEmail(entry, depth + 1);
    if (nested !== null) return nested;
  }
  return null;
};

export const parseClaudeAccountHint = (output: string): string | null => {
  try {
    return findEmail(JSON.parse(output));
  } catch {
    return null;
  }
};

export const isClaudeSignedIn = (output: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(output);
    return !(
      typeof parsed === "object" &&
      parsed !== null &&
      "loggedIn" in parsed &&
      parsed.loggedIn === false
    );
  } catch {
    return true;
  }
};

export const parseCodexAccountHint = (output: string): string | null => {
  const line = stripAnsi(output)
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0);
  if (line === undefined) return null;
  if (/logged in using chatgpt/i.test(line)) return "ChatGPT account";
  if (/logged in using an api key/i.test(line)) return "API key";
  return redactSecrets(line).slice(0, MAX_HINT_LENGTH);
};

const MuseUsage = Schema.fromJsonString(
  Schema.Struct({ allowance: Schema.Struct({ tier: Schema.String }) }),
);
const decodeMuseUsage = Schema.decodeUnknownOption(MuseUsage);

export const parseMuseAccountHint = (output: string): string | null => {
  const usage = decodeMuseUsage(output.trim());
  if (usage._tag === "None") return null;

  return redactSecrets(usage.value.allowance.tier).slice(0, MAX_HINT_LENGTH) || null;
};

export const isDevinSignedIn = (output: string): boolean =>
  !/\b(?:not (?:logged in|signed in|authenticated)|signed out|logged out|unauthenticated|authentication required|no credentials)\b/i.test(
    stripAnsi(output),
  );

const parseDevinAccountHint = (output: string): string | null => {
  if (!isDevinSignedIn(output)) return null;
  const text = stripAnsi(output);
  const account =
    /(?:logged in as|signed in as|authenticated as|email:|account:|user:)\s*([^\r\n]+)/i.exec(
      text,
    )?.[1];
  const org = /\b(?:organization|org):\s*([^\r\n]+)/i.exec(text)?.[1];
  const hint = [account, org].filter(Boolean).join(" / ");

  return redactSecrets(hint).slice(0, MAX_HINT_LENGTH) || null;
};

export const isAntigravitySignedIn = (output: string): boolean =>
  !/\b(?:not signed in|not logged in|unauthenticated|authentication required)\b/i.test(
    stripAnsi(output),
  );

export const parseAntigravityAccountHint = (output: string): string | null => {
  if (!isAntigravitySignedIn(output)) return null;
  const text = stripAnsi(output);
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(text)?.[0];
  if (email !== undefined) return email.length <= MAX_HINT_LENGTH ? email : null;
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find(
      (entry) =>
        entry.length > 0 && !/^(?:status|authenticated|signed in|logged in)[:.]?$/i.test(entry),
    );
  if (line === undefined) return null;
  const cleaned = line
    .replace(/^(?:signed in|logged in|authenticated)\s+(?:as|with)\s+/i, "")
    .trim();
  return redactSecrets(cleaned || line).slice(0, MAX_HINT_LENGTH) || null;
};

export const grokModelsRequest = (apiKey: string) => ({
  url: "https://api.x.ai/v1/models",
  headers: { Authorization: `Bearer ${apiKey}` },
});

const CATALOG: Readonly<Record<ProviderKind, CatalogEntry>> = {
  claude: {
    capabilities: {
      login: { kind: "cli", command: "claude auth login" },
      apiKey: {
        label: "Anthropic API key",
        placeholder: "sk-ant-…",
        docsUrl: "https://console.anthropic.com/settings/keys",
      },
      signOut: true,
      installCommand: "npm i -g @anthropic-ai/claude-code",
    },
    runtime: {
      loginArgs: ["auth", "login"],
      signOutArgs: ["auth", "logout"],
      statusCheck: { args: ["auth", "status", "--json"], isSignedIn: isClaudeSignedIn },
      accountHint: { args: ["auth", "status", "--json"], parse: parseClaudeAccountHint },
      apiKey: {
        sink: { kind: "env", name: "ANTHROPIC_API_KEY" },
        format: /^sk-ant-[A-Za-z0-9_-]{10,}$/,
        formatHint: "an Anthropic API key (it starts with sk-ant-)",
        vendor: "Anthropic",
        host: "api.anthropic.com",
        rejectStatuses: [401, 403],
        verify: (apiKey) => ({
          url: "https://api.anthropic.com/v1/models",
          headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        }),
      },
    },
  },
  codex: {
    capabilities: {
      login: { kind: "cli", command: "codex login" },
      apiKey: {
        label: "OpenAI API key",
        placeholder: "sk-…",
        docsUrl: "https://platform.openai.com/api-keys",
      },
      signOut: true,
      installCommand: "npm i -g @openai/codex",
    },
    runtime: {
      loginArgs: ["login"],
      remoteLoginArgs: ["login", "--device-auth"],
      signOutArgs: ["logout"],
      statusCheck: { args: ["login", "status"], isSignedIn: () => true },
      accountHint: { args: ["login", "status"], parse: parseCodexAccountHint },
      apiKey: {
        sink: { kind: "cli", args: ["login", "--with-api-key"] },
        format: /^sk-[A-Za-z0-9_-]{10,}$/,
        formatHint: "an OpenAI API key (it starts with sk-)",
        vendor: "OpenAI",
        host: "api.openai.com",
        rejectStatuses: [401, 403],
        verify: (apiKey) => ({
          url: "https://api.openai.com/v1/models",
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      },
    },
  },
  antigravity: {
    capabilities: {
      login: { kind: "cli", command: "agy login" },
      apiKey: {
        label: "Gemini API key",
        placeholder: "AIza…",
        docsUrl: "https://aistudio.google.com/apikey",
      },
      signOut: true,
      installCommand: null,
    },
    runtime: {
      loginArgs: ["login"],
      remoteLoginArgs: ["login", "--no-browser"],
      signOutArgs: ["logout"],
      statusCheck: { args: ["login", "--status"], isSignedIn: isAntigravitySignedIn },
      accountHint: { args: ["login", "--status"], parse: parseAntigravityAccountHint },
      apiKey: {
        sink: { kind: "env", name: "GEMINI_API_KEY", authMethod: "gemini-api-key" },
        format: /^AIza[A-Za-z0-9_-]{20,}$/,
        formatHint: "a Gemini API key (it starts with AIza)",
        vendor: "Google",
        host: "generativelanguage.googleapis.com",
        rejectStatuses: [400, 401, 403],
        verify: (apiKey) => ({
          url: "https://generativelanguage.googleapis.com/v1beta/models",
          headers: { "x-goog-api-key": apiKey },
        }),
      },
    },
  },
  opencode: {
    capabilities: {
      login: { kind: "terminal", command: "opencode auth login" },
      apiKey: null,
      signOut: false,
      installCommand: "curl -fsSL https://opencode.ai/install | bash",
    },
    runtime: {
      loginArgs: null,
      signOutArgs: null,
      statusCheck: null,
      accountHint: null,
      apiKey: null,
    },
  },
  fx: {
    capabilities: {
      login: { kind: "terminal", command: "fx login" },
      apiKey: null,
      signOut: false,
      installCommand:
        process.platform === "win32" ? null : "curl -fsSL https://fx.sh/setup.sh | bash",
    },
    runtime: {
      loginArgs: null,
      signOutArgs: null,
      statusCheck: null,
      accountHint: null,
      apiKey: null,
    },
  },
  copilot: {
    capabilities: {
      login: { kind: "cli", command: "copilot login" },
      apiKey: {
        label: "GitHub token (Copilot Requests)",
        placeholder: "github_pat_…",
        docsUrl: "https://github.com/settings/personal-access-tokens/new",
      },
      signOut: false,
      installCommand: "npm i -g @github/copilot",
    },
    runtime: {
      loginArgs: ["login"],
      signOutArgs: null,
      statusCheck: null,
      accountHint: null,
      apiKey: {
        sink: { kind: "env", name: "COPILOT_GITHUB_TOKEN" },
        format: /^(?:github_pat_[A-Za-z0-9_]{10,}|gh[ou]_[A-Za-z0-9]{16,})$/,
        formatHint: "a fine-grained GitHub token (it starts with github_pat_)",
        rejectPrefix: {
          prefix: "ghp_",
          message:
            "Classic tokens (ghp_…) don't work with Copilot CLI. Create a fine-grained token with the Copilot Requests permission.",
        },
        vendor: "GitHub",
        host: "api.github.com",
        rejectStatuses: [401, 403],
        verify: (apiKey) => ({
          url: "https://api.github.com/user",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "scuttle",
          },
        }),
      },
    },
  },
  cursor: {
    capabilities: {
      login: { kind: "terminal", command: "grok login" },
      apiKey: {
        label: "xAI API key",
        placeholder: "xai-...",
        docsUrl: "https://console.x.ai/",
      },
      signOut: true,
      installCommand: "curl -fsSL https://x.ai/cli/install.sh | bash",
    },
    runtime: {
      loginArgs: null,
      signOutArgs: ["logout"],
      statusCheck: null,
      accountHint: null,
      apiKey: {
        sink: { kind: "env", name: "XAI_API_KEY" },
        format: /^xai-[A-Za-z0-9_-]{10,}$/,
        formatHint: "an xAI API key (it starts with xai-)",
        vendor: "xAI",
        host: "api.x.ai",
        rejectStatuses: [401, 403],
        verify: grokModelsRequest,
      },
    },
  },
  devin: {
    capabilities: {
      login: { kind: "terminal", command: "devin auth login" },
      apiKey: {
        label: "Devin API key",
        placeholder: "cog_...",
        docsUrl: "https://docs.devin.ai/api-reference/personal-access-tokens",
      },
      signOut: true,
      installCommand:
        process.platform === "win32"
          ? "irm https://static.devin.ai/cli/setup.ps1 | iex"
          : "curl -fsSL https://cli.devin.ai/install.sh | bash",
    },
    runtime: {
      loginArgs: null,
      signOutArgs: ["auth", "logout"],
      statusCheck: { args: ["auth", "status"], isSignedIn: isDevinSignedIn },
      accountHint: { args: ["auth", "status"], parse: parseDevinAccountHint },
      apiKey: {
        sink: { kind: "env", name: "DEVIN_API_KEY" },
        format: /^cog_[A-Za-z0-9_-]{10,}$/,
        formatHint: "a Devin API key (it starts with cog_)",
        vendor: "Devin",
        host: "api.devin.ai",
        rejectStatuses: [401, 403],
        verify: (apiKey) => ({
          url: "https://api.devin.ai/v3/self",
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      },
    },
  },
  "mistral-vibe": {
    capabilities: {
      login: { kind: "terminal", command: "vibe --setup" },
      apiKey: {
        label: "Mistral API key",
        placeholder: "32-character key",
        docsUrl: "https://console.mistral.ai/api-keys",
      },
      signOut: false,
      installCommand:
        process.platform === "win32"
          ? "uv tool install mistral-vibe"
          : "curl -LsSf https://mistral.ai/vibe/install.sh | bash",
    },
    runtime: {
      loginArgs: null,
      signOutArgs: null,
      statusCheck: null,
      accountHint: null,
      apiKey: {
        sink: { kind: "env", name: "MISTRAL_API_KEY" },
        format: /^[A-Za-z0-9]{32}$/,
        formatHint: "a Mistral API key (32 letters and numbers)",
        vendor: "Mistral",
        host: "api.mistral.ai",
        rejectStatuses: [401, 403],
        verify: (apiKey) => ({
          url: "https://api.mistral.ai/v1/models",
          headers: { Authorization: `Bearer ${apiKey}` },
        }),
      },
    },
  },
  muse: {
    capabilities: {
      login: { kind: "terminal", command: "muse login" },
      apiKey: null,
      signOut: true,
      installCommand: null,
    },
    runtime: {
      loginArgs: null,
      signOutArgs: ["logout"],
      statusCheck: { args: ["usage", "--json"], isSignedIn: () => true },
      accountHint: { args: ["usage", "--json"], parse: parseMuseAccountHint },
      apiKey: null,
    },
  },
};

export const getAuthCatalogEntry = (kind: ProviderKind): CatalogEntry => CATALOG[kind];

export const getAuthCapabilities = (kind: ProviderKind): ProviderAuthCapabilities =>
  CATALOG[kind].capabilities;

export const getAuthRuntimeSpec = (kind: ProviderKind): AuthRuntimeSpec => CATALOG[kind].runtime;

export const deriveAuthStatus = (
  snapshot: Pick<ProviderSnapshot, "status" | "resolvedPath" | "message">,
  apiKey: ProviderApiKeySummary | null,
  accountHint: string | null,
): ProviderAuthStatus => {
  switch (snapshot.status) {
    case "probing":
      return { kind: "checking" };
    case "disabled":
      return { kind: "disabled" };
    case "unavailable":
      return snapshot.resolvedPath
        ? { kind: "error", message: safeErrorLine(snapshot.message ?? "The CLI failed to start.") }
        : { kind: "not_installed" };
    case "unauthenticated":
      return { kind: "signed_out" };
    case "ready":
      return apiKey
        ? { kind: "connected", method: "api_key", account: accountHint }
        : { kind: "connected", method: "account", account: accountHint };
  }
};
