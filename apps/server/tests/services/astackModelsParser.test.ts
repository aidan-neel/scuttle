import { describe, expect, it } from "bun:test";
import type { EffortLevel, ModelSelection } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import {
  type AstackProvider,
  parseAstackModels,
  resolveAstackModelTiers,
} from "../../src/services/astackModelsParser.ts";

const provider = (
  id: string,
  kind: AstackProvider["kind"] = "claude",
  extra: Partial<AstackProvider> = {},
): AstackProvider => ({
  id: ProviderId.make(id),
  kind,
  enabled: true,
  binaryPath: "",
  ...extra,
});

const claude = provider("claude");
const codex = provider("codex", "codex");
const antigravity = provider("antigravity", "antigravity");
const devin = provider("acp-devin", "acp-registry", { acpAgentId: "devin" });

const selection = (
  id: string,
  kind: AstackProvider["kind"],
  model: string,
  effort?: EffortLevel,
): ModelSelection => ({
  providerId: ProviderId.make(id),
  providerKind: kind,
  model,
  ...(effort ? { effort } : {}),
});

const FILE = `# astack models

Effort is capped at high: t3-code entries pin their reasoning option at high, except nano.
Orchestrator: Gemini 4 Neon (high) only. All delegated work runs on Claude.
Antigravity TOS: only Antigravity controls its own stack.

budget: medium

## t3-code

nano: claudeAgent/claude-haiku-5-5 effort=medium
small: claudeAgent/claude-sonnet-5-5 effort=high
medium: inherit
large: claudeAgent_claude_20/claude-opus-5-5 effort=extreme
max: claudeAgent/claude-fable-5-2 effort=high
design: claudeAgent/claude-opus-5-5
panel: codex/gpt-6.2-sol reasoningEffort=high, claudeAgent/claude-opus-5-5 effort=high
council: claudeAgent/claude-opus-5-5 effort=high, codex_3cd7262b-b862/gpt-6.2-sol reasoningEffort=high, acpRegistry_devin/swe-2-1-medium

## claude-code

nano: haiku
small: sonnet
panel: opus, sonnet
`;

const CLAUDE_CODE = FILE.slice(FILE.indexOf("## claude-code"));
const resolve = (text: string, providers: ReadonlyArray<AstackProvider>) =>
  resolveAstackModelTiers(parseAstackModels(text), providers);

describe("parseAstackModels", () => {
  it("reads sizes, seats and the shared budget, and ignores prose that contains colons", () => {
    expect(parseAstackModels(FILE)).toEqual({
      section: "t3-code",
      budget: "medium",
      sizes: {
        nano: { provider: "claudeAgent", model: "claude-haiku-5-5", effort: "medium" },
        small: { provider: "claudeAgent", model: "claude-sonnet-5-5", effort: "high" },
        large: { provider: "claudeAgent_claude_20", model: "claude-opus-5-5" },
        max: { provider: "claudeAgent", model: "claude-fable-5-2", effort: "high" },
        design: { provider: "claudeAgent", model: "claude-opus-5-5" },
      },
      panel: [
        { provider: "codex", model: "gpt-6.2-sol", effort: "high" },
        { provider: "claudeAgent", model: "claude-opus-5-5", effort: "high" },
      ],
      council: [
        { provider: "claudeAgent", model: "claude-opus-5-5", effort: "high" },
        { provider: "codex_3cd7262b-b862", model: "gpt-6.2-sol", effort: "high" },
        { provider: "acpRegistry_devin", model: "swe-2-1-medium" },
      ],
    });
  });

  it("prefers a scuttle section over the other harnesses and lets it set its own budget", () => {
    const parsed = parseAstackModels(
      `${FILE}\n## Scuttle\n\nbudget: large\nnano: codex/gpt-5.4-mini effort=low\n`,
    );
    expect(parsed).toEqual({
      section: "scuttle",
      budget: "large",
      sizes: { nano: { provider: "codex", model: "gpt-5.4-mini", effort: "low" } },
      panel: [],
      council: [],
    });
  });

  it("falls back to the claude-code section and accepts its bare aliases", () => {
    expect(parseAstackModels(CLAUDE_CODE)).toMatchObject({
      section: "claude-code",
      sizes: { nano: { provider: "claude", model: "haiku" } },
      panel: [
        { provider: "claude", model: "opus" },
        { provider: "claude", model: "sonnet" },
      ],
    });
  });

  it("drops entries without a provider outside the claude-code section", () => {
    const parsed = parseAstackModels(
      "## t3-code\nnano: haiku\nsmall: /model\nlarge: codex/\npanel: , opus, inherit\n",
    );
    expect(parsed).toMatchObject({ sizes: {}, panel: [] });
  });

  it("keeps slashes that belong to the model name", () => {
    expect(parseAstackModels("## t3-code\nnano: opencode/zai/glm-5\n").sizes.nano).toEqual({
      provider: "opencode",
      model: "zai/glm-5",
    });
  });

  it("reads files with Windows line endings", () => {
    expect(parseAstackModels(FILE.replaceAll("\n", "\r\n"))).toEqual(parseAstackModels(FILE));
  });

  it("returns nothing for an empty file, an unknown harness or an invalid budget", () => {
    const empty = { section: null, sizes: {}, panel: [], council: [] };
    expect(parseAstackModels("")).toEqual(empty);
    expect(parseAstackModels("## cursor\nnano: a/b\n")).toEqual(empty);
    expect(parseAstackModels("budget: huge\n")).toEqual(empty);
  });
});

describe("resolveAstackModelTiers", () => {
  it("maps every reference onto the enabled built-in providers", () => {
    expect(resolve(FILE, [claude, codex, devin])).toEqual({
      budget: "medium",
      nano: selection("claude", "claude", "claude-haiku-5-5", "medium"),
      small: selection("claude", "claude", "claude-sonnet-5-5", "high"),
      large: selection("claude", "claude", "claude-opus-5-5"),
      max: selection("claude", "claude", "claude-fable-5-2", "high"),
      design: selection("claude", "claude", "claude-opus-5-5"),
      panel: [
        selection("codex", "codex", "gpt-6.2-sol", "high"),
        selection("claude", "claude", "claude-opus-5-5", "high"),
      ],
      council: [
        selection("claude", "claude", "claude-opus-5-5", "high"),
        selection("codex", "codex", "gpt-6.2-sol", "high"),
        selection("acp-devin", "acp-registry", "swe-2-1-medium"),
      ],
    });
  });

  it("uses the account instance a reference names when Scuttle has it", () => {
    const second = provider("claude-claude_20");
    const tiers = resolve(FILE, [claude, second]);
    expect(tiers.large?.providerId).toBe(second.id);
    expect(tiers.nano?.providerId).toBe(claude.id);
  });

  it("uses another instance of the family when the built-in one is disabled", () => {
    const work = provider("claude-work");
    const tiers = resolve(FILE, [{ ...claude, enabled: false }, work]);
    expect(tiers.nano?.providerId).toBe(work.id);
  });

  it("skips sizes and seats whose provider is missing or disabled", () => {
    const tiers = resolve(FILE, [claude, { ...codex, enabled: false }]);
    expect(tiers.panel).toHaveLength(1);
    expect(tiers.council).toHaveLength(1);
    expect(resolve(FILE, [])).toEqual({ budget: "medium" });
  });

  it("never maps Antigravity, whether native, by binary or through ACP", () => {
    const lookalikes = [
      antigravity,
      provider("agy-acp", "acp-registry", { acpAgentId: "antigravity-cli" }),
      provider("sneaky", "acp-registry", { acpAgentId: "x", binaryPath: "/opt/bin/agy" }),
      claude,
    ];
    const text = `## t3-code
nano: antigravity/gemini-4-carbon
small: acpRegistry_antigravity-cli/gemini-4-carbon
medium: sneaky/gemini-4-carbon
large: acpRegistry_x/gemini-4-carbon
panel: antigravity/gemini-4-carbon, claudeAgent/claude-opus-5-5
council: agy-acp/gemini-4-carbon
`;
    expect(resolve(text, lookalikes)).toEqual({
      panel: [selection("claude", "claude", "claude-opus-5-5")],
    });
  });

  it("collapses seats that map to the same provider, model and effort", () => {
    const text = "## t3-code\npanel: claudeAgent/m effort=high, claudeAgent_b/m effort=high\n";
    expect(resolve(text, [claude]).panel).toHaveLength(1);
  });

  it("expands Claude aliases to the catalog slug and leaves other names alone", () => {
    const tiers = resolve(CLAUDE_CODE, [claude]);
    expect(tiers.nano?.model).toBe("claude-haiku-5-5");
    expect(tiers.panel?.map((seat) => seat.model)).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ]);
    expect(resolve("## claude-code\nnano: opusplan\n", [claude]).nano?.model).toBe("opusplan");
  });
});
