import { describe, expect, it } from "bun:test";
import { ProviderKind } from "@scuttle/contracts";
import { autoloadedRootFiles } from "../../src/services/contextScan/formatRepoContext.ts";

const none = new Set<string>();

describe("harness auto-load table", () => {
  it("lists the root files each harness loads", () => {
    expect(autoloadedRootFiles("claude", none)).toEqual(["CLAUDE.md"]);
    expect(autoloadedRootFiles("codex", none)).toEqual(["AGENTS.md"]);
    expect(autoloadedRootFiles("cursor", none)).toEqual(["AGENTS.md"]);
    expect(autoloadedRootFiles("devin", none)).toEqual(["AGENTS.md"]);
    expect(autoloadedRootFiles("mistral-vibe", none)).toEqual(["AGENTS.md"]);
    expect(autoloadedRootFiles("copilot", none)).toEqual(["AGENTS.md", "CLAUDE.md", "GEMINI.md"]);
  });

  it("makes opencode fall back to CLAUDE.md only when AGENTS.md is absent", () => {
    expect(autoloadedRootFiles("opencode", new Set(["AGENTS.md", "CLAUDE.md"]))).toEqual([
      "AGENTS.md",
    ]);
    expect(autoloadedRootFiles("opencode", new Set(["CLAUDE.md"]))).toEqual(["CLAUDE.md"]);
  });

  it("loads nothing for harnesses without native root-file support and covers every kind", () => {
    expect(autoloadedRootFiles("antigravity", none)).toEqual([]);
    expect(autoloadedRootFiles("muse", none)).toEqual([]);
    for (const kind of ProviderKind.literals) {
      expect(autoloadedRootFiles(kind, none)).toBeInstanceOf(Array);
    }
  });
});
