import { describe, expect, it } from "bun:test";
import type { ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import { apiKeyFormatError } from "../../src/providers/providerApiKeyCheck.ts";
import {
  deriveAuthStatus,
  getAuthCapabilities,
  getAuthRuntimeSpec,
  isAntigravitySignedIn,
  isClaudeSignedIn,
  parseAntigravityAccountHint,
  parseClaudeAccountHint,
  parseCodexAccountHint,
} from "../../src/providers/providerAuthCatalog.ts";

const KINDS: ReadonlyArray<ProviderKind> = [
  "claude",
  "codex",
  "antigravity",
  "opencode",
  "fx",
  "copilot",
  "muse",
  "devin",
  "mistral-vibe",
  "cursor",
];

const snapshot = (
  status: ProviderSnapshot["status"],
  extra: Partial<Pick<ProviderSnapshot, "resolvedPath" | "message">> = {},
) => ({ status, ...extra });

const KEY = { masked: "••••abcd", savedAt: "2026-01-01T00:00:00.000Z" };

describe("deriveAuthStatus", () => {
  it.each([
    ["probing", snapshot("probing"), null, null, { kind: "checking" }],
    ["disabled", snapshot("disabled"), null, null, { kind: "disabled" }],
    ["missing binary", snapshot("unavailable"), null, null, { kind: "not_installed" }],
    [
      "broken binary",
      snapshot("unavailable", { resolvedPath: "/bin/claude", message: "boom" }),
      null,
      null,
      { kind: "error", message: "boom" },
    ],
    ["signed out", snapshot("unauthenticated"), null, null, { kind: "signed_out" }],
    [
      "account",
      snapshot("ready"),
      null,
      "me@example.com",
      { kind: "connected", method: "account", account: "me@example.com" },
    ],
    [
      "account without a hint",
      snapshot("ready"),
      null,
      null,
      { kind: "connected", method: "account", account: null },
    ],
    [
      "api key",
      snapshot("ready"),
      KEY,
      null,
      { kind: "connected", method: "api_key", account: null },
    ],
  ] as const)("maps %s", (_name, snap, key, hint, expected) => {
    expect(deriveAuthStatus(snap, key, hint)).toEqual(expected);
  });

  it("redacts secrets in an unavailable message", () => {
    const status = deriveAuthStatus(
      snapshot("unavailable", {
        resolvedPath: "/bin/claude",
        message: "failed with sk-ant-api03-ABCDEFGHIJKLMNOP",
      }),
      null,
      null,
    );

    expect(JSON.stringify(status)).not.toContain("sk-ant");
  });
});

describe("auth catalog", () => {
  it("covers every provider kind", () => {
    for (const kind of KINDS) expect(getAuthCapabilities(kind)).toBeDefined();
  });

  it("describes the CLI login for claude, codex, antigravity and copilot", () => {
    expect(getAuthCapabilities("claude").login).toEqual({
      kind: "cli",
      command: "claude auth login",
    });
    expect(getAuthCapabilities("antigravity").login).toEqual({
      kind: "cli",
      command: "agy login",
    });
    expect(getAuthRuntimeSpec("claude").loginArgs).toEqual(["auth", "login"]);
    expect(getAuthRuntimeSpec("codex").loginArgs).toEqual(["login"]);
    expect(getAuthRuntimeSpec("codex").remoteLoginArgs).toEqual(["login", "--device-auth"]);
    expect(getAuthRuntimeSpec("antigravity").loginArgs).toEqual(["login"]);
    expect(getAuthRuntimeSpec("antigravity").remoteLoginArgs).toEqual(["login", "--no-browser"]);
    expect(getAuthRuntimeSpec("antigravity").signOutArgs).toEqual(["logout"]);
    expect(getAuthRuntimeSpec("copilot").loginArgs).toEqual(["login"]);
  });

  it("sends opencode to a terminal", () => {
    expect(getAuthCapabilities("opencode").login).toEqual({
      kind: "terminal",
      command: "opencode auth login",
    });
  });

  it("offers Grok terminal login and verifies xAI keys against the model list", () => {
    expect(getAuthCapabilities("cursor").login).toEqual({
      kind: "terminal",
      command: "grok login",
    });
    const spec = getAuthRuntimeSpec("cursor");
    expect(spec.signOutArgs).toEqual(["logout"]);
    expect(spec.apiKey?.sink).toEqual({ kind: "env", name: "XAI_API_KEY" });
    expect(spec.apiKey?.verify("fixture")).toEqual({
      url: "https://api.x.ai/v1/models",
      headers: { Authorization: "Bearer fixture" },
    });
  });

  it("recognizes Devin accounts, signed-out status, and API key verification", () => {
    expect(getAuthCapabilities("devin").login).toEqual({
      kind: "terminal",
      command: "devin auth login",
    });
    const spec = getAuthRuntimeSpec("devin");
    expect(spec.signOutArgs).toEqual(["auth", "logout"]);
    expect(spec.accountHint?.parse("Logged in as user@example.com\nOrganization: Example")).toBe(
      "user@example.com / Example",
    );
    expect(spec.statusCheck?.isSignedIn("Not authenticated")).toBe(false);
    expect(spec.apiKey?.sink).toEqual({ kind: "env", name: "DEVIN_API_KEY" });
    expect(spec.apiKey?.verify("test")).toEqual({
      url: "https://api.devin.ai/v3/self",
      headers: { Authorization: "Bearer test" },
    });
  });

  it("recognizes Mistral Vibe setup, API keys, and model verification", () => {
    expect(getAuthCapabilities("mistral-vibe").login).toEqual({
      kind: "terminal",
      command: "vibe --setup",
    });
    const spec = getAuthRuntimeSpec("mistral-vibe");
    expect(spec.signOutArgs).toBeNull();
    expect(spec.apiKey?.sink).toEqual({ kind: "env", name: "MISTRAL_API_KEY" });
    expect(spec.apiKey?.format.test("a".repeat(32))).toBe(true);
    expect(spec.apiKey?.format.test("not-a-mistral-key")).toBe(false);
    expect(spec.apiKey?.verify("test")).toEqual({
      url: "https://api.mistral.ai/v1/models",
      headers: { Authorization: "Bearer test" },
    });
  });

  it("only offers sign-out where the CLI can do it", () => {
    expect(KINDS.filter((kind) => getAuthCapabilities(kind).signOut)).toEqual([
      "claude",
      "codex",
      "antigravity",
      "muse",
      "devin",
      "cursor",
    ]);
    expect(getAuthRuntimeSpec("claude").signOutArgs).toEqual(["auth", "logout"]);
    expect(getAuthRuntimeSpec("codex").signOutArgs).toEqual(["logout"]);
    expect(getAuthRuntimeSpec("antigravity").signOutArgs).toEqual(["logout"]);
  });

  it("stores claude, antigravity and copilot keys in env and codex keys through the CLI", () => {
    expect(getAuthRuntimeSpec("claude").apiKey?.sink).toEqual({
      kind: "env",
      name: "ANTHROPIC_API_KEY",
    });
    expect(getAuthRuntimeSpec("antigravity").apiKey?.sink).toEqual({
      kind: "env",
      name: "GEMINI_API_KEY",
      authMethod: "gemini-api-key",
    });
    expect(getAuthRuntimeSpec("copilot").apiKey?.sink).toEqual({
      kind: "env",
      name: "COPILOT_GITHUB_TOKEN",
    });
    expect(getAuthRuntimeSpec("codex").apiKey?.sink).toEqual({
      kind: "cli",
      args: ["login", "--with-api-key"],
    });
    expect(getAuthCapabilities("opencode").apiKey).toBeNull();
  });

  it("verifies keys against each vendor's models endpoint", () => {
    const claude = getAuthRuntimeSpec("claude").apiKey?.verify("sk-ant-x");
    const openai = getAuthRuntimeSpec("codex").apiKey?.verify("sk-x");

    expect(claude?.url).toBe("https://api.anthropic.com/v1/models");
    expect(claude?.headers).toEqual({ "x-api-key": "sk-ant-x", "anthropic-version": "2023-06-01" });
    expect(openai?.headers).toEqual({ Authorization: "Bearer sk-x" });
  });

  it("checks each key format", () => {
    const formats = (kind: ProviderKind) => getAuthRuntimeSpec(kind).apiKey?.format;

    expect(formats("claude")?.test("sk-ant-api03-abcdefghij")).toBe(true);
    expect(formats("claude")?.test("sk-abcdefghijkl")).toBe(false);
    expect(formats("codex")?.test("sk-proj-abcdefghij")).toBe(true);
    expect(formats("antigravity")?.test(`AIza${"a".repeat(30)}`)).toBe(true);
    expect(formats("copilot")?.test("github_pat_abcdefghij12")).toBe(true);
    expect(formats("copilot")?.test("not-a-token")).toBe(false);
    expect(formats("copilot")?.test(`gho_${"a".repeat(30)}`)).toBe(true);
    expect(formats("copilot")?.test(`ghp_${"a".repeat(30)}`)).toBe(false);
  });

  it("explains that classic GitHub tokens don't work with Copilot CLI", () => {
    const spec = getAuthRuntimeSpec("copilot").apiKey;

    expect(spec && apiKeyFormatError(spec, `ghp_${"a".repeat(30)}`)).toBe(
      "Classic tokens (ghp_…) don't work with Copilot CLI. Create a fine-grained token with the Copilot Requests permission.",
    );
    expect(getAuthCapabilities("copilot").apiKey).toMatchObject({
      label: "GitHub token (Copilot Requests)",
      placeholder: "github_pat_…",
    });
  });

  it("treats claude status JSON with loggedIn false as signed out", () => {
    expect(isClaudeSignedIn('{"loggedIn":false}')).toBe(false);
    expect(isClaudeSignedIn('{"loggedIn":true}')).toBe(true);
    expect(isClaudeSignedIn("")).toBe(true);
  });
});

describe("account hints", () => {
  it("reads an email from claude status JSON and never a token", () => {
    expect(parseClaudeAccountHint('{"loggedIn":true,"email":"a@b.co","token":"secret"}')).toBe(
      "a@b.co",
    );
    expect(parseClaudeAccountHint('{"account":{"emailAddress":"x@y.z"}}')).toBe("x@y.z");
    expect(parseClaudeAccountHint('{"token":"secret"}')).toBeNull();
    expect(parseClaudeAccountHint("not json")).toBeNull();
  });

  it("names the codex login method and falls back to the first line", () => {
    expect(parseCodexAccountHint("Logged in using ChatGPT\nmore")).toBe("ChatGPT account");
    expect(parseCodexAccountHint("Logged in using an API key - sk-proj-abc")).toBe("API key");
    expect(parseCodexAccountHint("Signed in as dev\nmore")).toBe("Signed in as dev");
    expect(parseCodexAccountHint("   \n")).toBeNull();
    expect(parseCodexAccountHint("Logged in using sk-proj-ABCDEFGHIJKLMNOPQRSTUV")).not.toContain(
      "sk-proj",
    );
  });

  it("parses antigravity status output and ignores signed-out messages", () => {
    expect(isAntigravitySignedIn("Error: not signed in; run 'agy login' to sign in")).toBe(false);
    expect(isAntigravitySignedIn("Signed in as dev@example.com")).toBe(true);
    expect(parseAntigravityAccountHint("Signed in as dev@example.com")).toBe("dev@example.com");
    expect(parseAntigravityAccountHint("Error: not signed in")).toBeNull();
  });
});
