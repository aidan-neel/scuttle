import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ProviderConfig } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { buildProviderRuntime } from "../../src/providers/adapterSupport.ts";
import { credentialsPath } from "../../src/providers/providerKeyStore.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { type AuthHarness, makeAuthHarness } from "../support/providerAuthHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const claude = ProviderId.make("claude");
const codex = ProviderId.make("codex");
const KEY = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV9876";
const OPENAI_KEY = "sk-proj-ABCDEFGHIJKLMNOPQRSTUV4321";
let harness: AuthHarness | undefined;

afterEach(async () => {
  await harness?.dispose();
  harness = undefined;
});

interface FetchCall {
  readonly url: string;
  readonly headers: Record<string, string>;
}

const fakeFetch = (respond: () => Response | Error) => {
  const calls: FetchCall[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: { ...(init?.headers as Record<string, string>) } });
    const result = respond();
    if (result instanceof Error) throw result;
    return result;
  }) as unknown as typeof fetch;
  return { fn, calls };
};

const setup = async (
  kind: "claude" | "codex" | "copilot",
  respond: () => Response | Error = () => new Response("{}", { status: 200 }),
  env: Record<string, string> = {},
) => {
  const fetcher = fakeFetch(respond);
  const h = makeAuthHarness(temp.make("scuttle-auth-key-"), { fetch: fetcher.fn });
  harness = h;
  await h.useFake(kind, env, { clearApiKey: false });
  return { h, fetcher };
};

const save = async (h: AuthHarness, id: ProviderId, key: string) => {
  const result = await h.auth((s) => s.saveApiKey(id, key));
  if (result.kind !== "saved") throw new Error(`Expected the key to save: ${result.message}`);
  return result.info;
};

const rejected = async (h: AuthHarness, id: ProviderId, key: string) => {
  const result = await h.auth((s) => s.saveApiKey(id, key));
  if (result.kind !== "rejected") throw new Error("Expected the key to be rejected.");
  return result.message;
};

const credentialFile = (h: AuthHarness) => NodeFS.readFileSync(credentialsPath(h.dataDir), "utf8");

describe("ProviderAuthService API keys", () => {
  it("verifies, stores 0600 and injects the key so the provider becomes ready", async () => {
    const { h, fetcher } = await setup("claude");

    const info = await save(h, claude, `  ${KEY}  `);

    expect(fetcher.calls).toEqual([
      {
        url: "https://api.anthropic.com/v1/models",
        headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01" },
      },
    ]);
    expect(info.apiKey?.masked).toBe("••••9876");
    expect(info.status).toMatchObject({ kind: "connected", method: "api_key" });
    expect(JSON.stringify(info)).not.toContain(KEY);
    expect(NodeFS.statSync(credentialsPath(h.dataDir)).mode & 0o777).toBe(0o600);

    const config = await h.run(
      Effect.gen(function* () {
        return yield* (yield* ProviderService.ProviderService).getConfig(claude);
      }),
    );
    expect(buildProviderRuntime("claude", config, h.dataDir).env.ANTHROPIC_API_KEY).toBe(KEY);
  });

  it("does not let a stored key override an explicit provider env var", async () => {
    const { h } = await setup("claude", undefined, { ANTHROPIC_API_KEY: "explicit" });
    await save(h, claude, KEY);
    const config: ProviderConfig = await h.run(
      Effect.gen(function* () {
        return yield* (yield* ProviderService.ProviderService).getConfig(claude);
      }),
    );

    expect(buildProviderRuntime("claude", config, h.dataDir).env.ANTHROPIC_API_KEY).toBe(
      "explicit",
    );
  });

  it("rejects a key the vendor refuses without storing it or echoing it", async () => {
    const { h } = await setup("claude", () => new Response("{}", { status: 401 }));

    const message = await rejected(h, claude, KEY);

    expect(message).toBe("Anthropic rejected this key. Check it and try again.");
    expect(message).not.toContain(KEY);
    expect(NodeFS.existsSync(credentialsPath(h.dataDir))).toBe(false);
  });

  it("treats 403 the same as 401", async () => {
    const { h } = await setup("claude", () => new Response("{}", { status: 403 }));

    expect(await rejected(h, claude, KEY)).toBe(
      "Anthropic rejected this key. Check it and try again.",
    );
  });

  it("reports a network failure with the host and no key", async () => {
    const { h } = await setup("claude", () => new Error(`connect failed for ${KEY}`));

    const message = await rejected(h, claude, KEY);

    expect(message).toBe(
      "Couldn't reach api.anthropic.com to verify the key. Check your connection and try again.",
    );
    expect(message).not.toContain(KEY);
    expect(NodeFS.existsSync(credentialsPath(h.dataDir))).toBe(false);
  });

  it("rejects a malformed key before any network call", async () => {
    const { h, fetcher } = await setup("claude");

    const message = await rejected(h, claude, "not-an-anthropic-key");

    expect(message).toContain("Anthropic API key");
    expect(message).not.toContain("not-an-anthropic-key");
    expect(fetcher.calls).toHaveLength(0);
  });

  it("refuses providers that do not take API keys", async () => {
    const { h } = await setup("claude");

    const error = await h.auth((s) => Effect.flip(s.saveApiKey(ProviderId.make("opencode"), KEY)));

    expect(error.httpStatus).toBe(400);
    expect(error.message).toBe("OpenCode doesn't use API keys.");
  });

  it("removes a stored key and falls back to signed out", async () => {
    const { h } = await setup("claude");
    await save(h, claude, KEY);

    const info = await h.auth((s) => s.removeApiKey(claude));

    expect(info.apiKey).toBeNull();
    expect(info.status.kind).toBe("signed_out");
    expect(credentialFile(h)).not.toContain(KEY);
  });

  it("signs out through the CLI and clears the stored key", async () => {
    const { h } = await setup("claude");
    await save(h, claude, KEY);
    NodeFS.writeFileSync(NodePath.join(h.configDir, ".credentials.json"), "{}");

    const info = await h.auth((s) => s.signOut(claude));

    expect(h.readFake("logout")).toBe("1");
    expect(NodeFS.existsSync(NodePath.join(h.configDir, ".credentials.json"))).toBe(false);
    expect(info.apiKey).toBeNull();
    expect(info.status.kind).toBe("signed_out");
  });

  it("only removes the key when the provider has no sign-out command", async () => {
    const { h } = await setup("copilot");
    const copilot = ProviderId.make("copilot");
    const token = "github_pat_ABCDEFGHIJKLMNOP1234";

    const saved = await save(h, copilot, token);
    expect(saved.apiKey?.masked).toBe("••••1234");
    const info = await h.auth((s) => s.signOut(copilot));

    expect(info.apiKey).toBeNull();
  });

  it("hands a codex key to the CLI on stdin and keeps only the masked summary", async () => {
    const { h, fetcher } = await setup("codex");

    const info = await save(h, codex, OPENAI_KEY);

    expect(fetcher.calls[0]?.headers).toEqual({ Authorization: `Bearer ${OPENAI_KEY}` });
    expect(h.readFake("stored-key")).toBe(OPENAI_KEY);
    expect(info.apiKey?.masked).toBe("••••4321");
    expect(credentialFile(h)).not.toContain(OPENAI_KEY);
    expect(JSON.stringify(info)).not.toContain(OPENAI_KEY);
  });

  it("drops the codex summary when the CLI signs out", async () => {
    const { h } = await setup("codex");
    await save(h, codex, OPENAI_KEY);

    const info = await h.auth((s) => s.signOut(codex));

    expect(h.readFake("logout")).toBe("1");
    expect(info.apiKey).toBeNull();
    expect(credentialFile(h)).not.toContain("codex");
  });

  it("signs codex out when its API key is removed", async () => {
    const { h } = await setup("codex");
    await save(h, codex, OPENAI_KEY);

    const info = await h.auth((s) => s.removeApiKey(codex));

    expect(h.readFake("logout")).toBe("1");
    expect(info.apiKey).toBeNull();
  });

  it("surfaces a codex storage failure without leaking the key", async () => {
    const { h } = await setup("codex", undefined, { FAKE_STORE_FAIL: "1" });

    const error = await h.auth((s) => Effect.flip(s.saveApiKey(codex, OPENAI_KEY)));

    expect(error.httpStatus).toBe(400);
    expect(error.message).toStartWith("Codex couldn't save the key.");
    expect(JSON.stringify(error)).not.toContain(OPENAI_KEY);
    expect(NodeFS.existsSync(credentialsPath(h.dataDir))).toBe(false);
  });

  it("switches antigravity to the Gemini key auth method and back", async () => {
    const { h, fetcher } = await setup("claude");
    const agy = ProviderId.make("antigravity");
    const geminiKey = `AIza${"b".repeat(35)}`;
    const authMethod = () =>
      h.run(
        Effect.gen(function* () {
          return (yield* (yield* ProviderService.ProviderService).getConfig(agy)).authMethod;
        }),
      );

    const saved = await save(h, agy, geminiKey);
    expect(fetcher.calls[0]?.headers).toEqual({ "x-goog-api-key": geminiKey });
    expect(saved.apiKey?.masked).toBe("••••bbbb");
    expect(await authMethod()).toBe("gemini-api-key");

    await h.auth((s) => s.removeApiKey(agy));
    expect(await authMethod()).toBeUndefined();
  });

  it("restores the earlier Gemini auth method on remove, but leaves a method the user changed", async () => {
    const { h } = await setup("claude");
    const agy = ProviderId.make("antigravity");
    const geminiKey = `AIza${"b".repeat(35)}`;
    const setMethod = (authMethod: "agent-platform" | "oauth-personal") =>
      h.run(
        Effect.gen(function* () {
          yield* (yield* ProviderService.ProviderService).updateConfig(agy, { authMethod });
        }),
      );
    const authMethod = () =>
      h.run(
        Effect.gen(function* () {
          return (yield* (yield* ProviderService.ProviderService).getConfig(agy)).authMethod;
        }),
      );

    await setMethod("agent-platform");
    await save(h, agy, geminiKey);
    await save(h, agy, geminiKey);
    expect(await authMethod()).toBe("gemini-api-key");
    await h.auth((s) => s.removeApiKey(agy));
    expect(await authMethod()).toBe("agent-platform");

    await save(h, agy, geminiKey);
    await setMethod("oauth-personal");
    await h.auth((s) => s.removeApiKey(agy));
    expect(await authMethod()).toBe("oauth-personal");
  });

  it("stores the copilot token under COPILOT_GITHUB_TOKEN and refuses classic tokens", async () => {
    const { h } = await setup("copilot");
    const copilot = ProviderId.make("copilot");

    const classic = await rejected(h, copilot, `ghp_${"a".repeat(30)}`);
    await save(h, copilot, "github_pat_ABCDEFGHIJKLMNOP1234");
    const config = await h.run(
      Effect.gen(function* () {
        return yield* (yield* ProviderService.ProviderService).getConfig(copilot);
      }),
    );
    const { env } = buildProviderRuntime("copilot", config, h.dataDir);

    expect(classic).toStartWith("Classic tokens (ghp_…) don't work with Copilot CLI.");
    expect(env.COPILOT_GITHUB_TOKEN).toBe("github_pat_ABCDEFGHIJKLMNOP1234");
    expect(env.GH_TOKEN).toBeUndefined();
  });

  it("treats a Gemini 400 as a rejected key", async () => {
    const { h } = await setup("claude", () => new Response("{}", { status: 400 }));

    const message = await rejected(h, ProviderId.make("antigravity"), `AIza${"c".repeat(35)}`);

    expect(message).toBe("Google rejected this key. Check it and try again.");
  });
});
