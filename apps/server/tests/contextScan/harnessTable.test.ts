import { describe, expect, it } from "bun:test";
import { ProviderKind } from "@scuttle/contracts";
import { HARNESS_AUTOLOADED_ROOT_FILES } from "../../src/services/contextScan/formatRepoContext.ts";

describe("harness auto-load table", () => {
  it("lists the root files each harness loads and covers every provider kind", () => {
    expect(HARNESS_AUTOLOADED_ROOT_FILES.claude).toEqual(["CLAUDE.md"]);
    expect(HARNESS_AUTOLOADED_ROOT_FILES.codex).toEqual(["AGENTS.md"]);
    expect(HARNESS_AUTOLOADED_ROOT_FILES.opencode).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(HARNESS_AUTOLOADED_ROOT_FILES.copilot).toEqual(["AGENTS.md", "CLAUDE.md"]);
    expect(Object.keys(HARNESS_AUTOLOADED_ROOT_FILES).toSorted()).toEqual(
      [...ProviderKind.literals].toSorted(),
    );
  });
});
