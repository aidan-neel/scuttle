import { describe, expect, it } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import { helperModelEnv } from "../../src/providers/claudeEnv.ts";

const claude = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "m",
} as const;

describe("helperModelEnv", () => {
  it("disables the advisor and session titling for a Claude worker with helper models off", () => {
    expect(helperModelEnv({ ...claude, helperModels: "off" })).toEqual({
      CLAUDE_CODE_DISABLE_ADVISOR_TOOL: "1",
      CLAUDE_CODE_DISABLE_TERMINAL_TITLE: "1",
    });
  });

  it("changes nothing by default or for another harness", () => {
    expect(helperModelEnv(claude)).toEqual({});
    expect(helperModelEnv(undefined)).toEqual({});
    expect(helperModelEnv({ ...claude, providerKind: "codex", helperModels: "off" })).toEqual({});
  });
});
