import { describe, expect, it } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import { buildClaudeTurnEnv, helperModelEnv } from "../../src/providers/claudeEnv.ts";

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

describe("buildClaudeTurnEnv", () => {
  const inherited = { PATH: "/bin", CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" };

  it("drops an autocompact override inherited from the shell", () => {
    expect(buildClaudeTurnEnv(inherited, undefined)).toEqual({ PATH: "/bin" });
    expect(buildClaudeTurnEnv(inherited, { SCUTTLE_THREAD_ID: "t" }, { OTHER: "1" })).toEqual({
      PATH: "/bin",
      SCUTTLE_THREAD_ID: "t",
    });
  });

  it("drops it under any casing, since Windows variables ignore case", () => {
    expect(buildClaudeTurnEnv({ Claude_AutoCompact_Pct_Override: "50" }, undefined)).toEqual({});
  });

  it("keeps an autocompact override set in the provider's own env", () => {
    const configEnv = { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "80" };
    expect(buildClaudeTurnEnv({ ...inherited, ...configEnv }, undefined, configEnv)).toEqual({
      PATH: "/bin",
      CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "80",
    });
  });
});
