import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  credentialsPath,
  getCredential,
  getKeySummary,
  maskApiKey,
  providerKeyEnv,
  removeCredential,
  saveCredential,
} from "../../src/providers/providerKeyStore.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { expectMode } from "../support/platform.ts";

const temp = useTempDirs();
const SAVED_AT = "2026-01-01T00:00:00.000Z";
const SECRET = "sk-ant-api03-SECRETSECRET1234";

const envEntry = (secret: string | null = SECRET) => ({
  secret,
  masked: maskApiKey(SECRET),
  sink: { kind: "env", name: "ANTHROPIC_API_KEY" } as const,
  savedAt: SAVED_AT,
});

describe("providerKeyStore", () => {
  it("masks all but the last four characters", () => {
    expect(maskApiKey(SECRET)).toBe("••••1234");
  });

  it("writes the file with mode 0600 inside a 0700 directory", () => {
    const dataDir = NodePath.join(temp.make("scuttle-keys-"), "nested", "data");
    NodeFS.mkdirSync(dataDir, { recursive: true, mode: 0o755 });
    NodeFS.chmodSync(dataDir, 0o755);

    saveCredential(dataDir, "claude", envEntry());

    expect(NodeFS.existsSync(credentialsPath(dataDir))).toBe(true);
    expectMode(credentialsPath(dataDir), 0o600);
    expectMode(NodePath.dirname(credentialsPath(dataDir)), 0o700);
    expectMode(dataDir, 0o755);
  });

  it("leaves no temp files behind after a save", () => {
    const dataDir = temp.make("scuttle-keys-");

    saveCredential(dataDir, "claude", envEntry());
    saveCredential(dataDir, "copilot", envEntry());

    expect(NodeFS.readdirSync(NodePath.dirname(credentialsPath(dataDir)))).toEqual([
      "provider-credentials.json",
    ]);
  });

  it("returns only the masked summary and the env vars to inject", () => {
    const dataDir = temp.make("scuttle-keys-");
    saveCredential(dataDir, "claude", envEntry());

    expect(getKeySummary(dataDir, "claude")).toEqual({ masked: "••••1234", savedAt: SAVED_AT });
    expect(JSON.stringify(getKeySummary(dataDir, "claude"))).not.toContain(SECRET);
    expect(providerKeyEnv(dataDir, "claude")).toEqual({ ANTHROPIC_API_KEY: SECRET });
    expect(providerKeyEnv(dataDir, "other")).toEqual({});
  });

  it("injects nothing for a CLI-sink entry and stores no secret for it", () => {
    const dataDir = temp.make("scuttle-keys-");
    saveCredential(dataDir, "codex", { ...envEntry(null), sink: { kind: "cli" } });

    expect(providerKeyEnv(dataDir, "codex")).toEqual({});
    expect(NodeFS.readFileSync(credentialsPath(dataDir), "utf8")).not.toContain("secret");
    expect(getCredential(dataDir, "codex")?.sink).toEqual({ kind: "cli" });
  });

  it("removes one provider and keeps the rest", () => {
    const dataDir = temp.make("scuttle-keys-");
    saveCredential(dataDir, "claude", envEntry());
    saveCredential(dataDir, "copilot", envEntry("ghp_x"));

    expect(removeCredential(dataDir, "claude")?.masked).toBe("••••1234");
    expect(removeCredential(dataDir, "claude")).toBeNull();
    expect(getKeySummary(dataDir, "claude")).toBeNull();
    expect(getKeySummary(dataDir, "copilot")).not.toBeNull();
  });

  it("treats a missing or corrupt file as empty", () => {
    const dataDir = temp.make("scuttle-keys-");
    expect(getKeySummary(dataDir, "claude")).toBeNull();

    NodeFS.mkdirSync(NodePath.dirname(credentialsPath(dataDir)), { recursive: true });
    NodeFS.writeFileSync(credentialsPath(dataDir), "{not json");
    expect(getKeySummary(dataDir, "claude")).toBeNull();

    NodeFS.writeFileSync(credentialsPath(dataDir), '{"claude":{"masked":1}}');
    expect(providerKeyEnv(dataDir, "claude")).toEqual({});
  });
});
