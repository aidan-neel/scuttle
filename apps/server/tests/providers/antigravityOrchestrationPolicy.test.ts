import { describe, expect, it } from "bun:test";
import { ProviderKind, ProviderSnapshot } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  checkAntigravityOrchestrationPolicy,
  isAntigravityInstance,
} from "../../src/providers/antigravityPolicy.ts";
import { pickDefaultModelSelection } from "../../src/services/agent/agentPrompts.ts";

const check = (callerProviderKind: ProviderKind | null | undefined, target: ProviderKind) =>
  checkAntigravityOrchestrationPolicy({
    callerProviderKind,
    targetProviderKind: target,
    actionLabel: "delegating a worker task",
  });

const snapshot = (id: string, kind: ProviderKind, authMethod?: string) =>
  Schema.decodeUnknownSync(ProviderSnapshot)({
    id,
    kind,
    name: id,
    enabled: true,
    status: "ready",
    binaryPath: kind === "antigravity" ? "agy" : kind,
    launchArgs: "",
    ...(authMethod ? { authMethod } : {}),
    models: [{ slug: `${id}-model`, name: id, isDefault: true, efforts: [] }],
    checkedAt: "2026-11-29T00:00:00.000Z",
  });

describe("checkAntigravityOrchestrationPolicy", () => {
  it("blocks every non-Antigravity or unknown caller from an Antigravity target", () => {
    for (const caller of [...ProviderKind.literals, null, undefined]) {
      if (caller === "antigravity") continue;
      expect(check(caller, "antigravity")).toContain("Antigravity Terms of Service");
    }
    expect(check("claude", "antigravity")).toContain("from Claude");
    expect(check("codex", "antigravity")).toContain("from Codex");
    expect(check("acp-registry", "antigravity")).toContain("an ACP Registry agent");
    expect(check(undefined, "antigravity")).toContain("an unidentified caller");
  });

  it("lets Antigravity control every provider and leaves other targets alone", () => {
    for (const target of ProviderKind.literals) expect(check("antigravity", target)).toBeNull();
    expect(check("claude", "codex")).toBeNull();
    expect(check(undefined, "claude")).toBeNull();
  });
});

describe("isAntigravityInstance", () => {
  const acp = { kind: "acp-registry", binaryPath: "" } as const;

  it("recognizes Antigravity run through another provider kind", () => {
    expect(isAntigravityInstance({ kind: "antigravity", binaryPath: "" })).toBe(true);
    expect(isAntigravityInstance({ ...acp, binaryPath: "/usr/local/bin/agy" })).toBe(true);
    expect(isAntigravityInstance({ ...acp, binaryPath: "C:\\Tools\\agy.exe" })).toBe(true);
    expect(isAntigravityInstance({ ...acp, acpAgentId: "google-antigravity" })).toBe(true);
  });

  it("does not match unrelated agents", () => {
    expect(isAntigravityInstance({ ...acp, acpAgentId: "devin" })).toBe(false);
    expect(isAntigravityInstance({ kind: "claude", binaryPath: "/opt/agy/claude" })).toBe(false);
  });
});

describe("pickDefaultModelSelection", () => {
  const agy = snapshot("antigravity-api", "antigravity", "gemini-api-key");
  const codex = snapshot("codex", "codex");

  it("skips API-key Antigravity only when excludeAntigravity is set", () => {
    const options = { excludeConsumerAntigravity: true };
    expect(pickDefaultModelSelection([agy, codex], options).providerKind).toBe("antigravity");
    expect(
      pickDefaultModelSelection([agy, codex], { ...options, excludeAntigravity: true })
        .providerKind,
    ).toBe("codex");
  });

  it("falls back to Claude when Antigravity is the only provider", () => {
    expect(pickDefaultModelSelection([agy], { excludeAntigravity: true }).providerKind).toBe(
      "claude",
    );
  });
});
