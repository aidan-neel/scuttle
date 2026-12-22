import { describe, expect, it } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import { getBuiltInProviderSpec } from "../../src/providers/catalog.ts";
import { initialProbingSnapshot } from "../../src/services/providerConfigHelpers.ts";

const claudeModels = () => getBuiltInProviderSpec("claude").fallbackModels;

describe("Claude provider models", () => {
  it("offers Claude Opus 5.6 next to Opus 5.5", () => {
    const models = claudeModels();
    const slugs = models.map((model) => model.slug);
    expect(slugs).toContain("claude-opus-5-6");
    expect(slugs).toContain("claude-opus-5-5");
    expect(slugs.indexOf("claude-opus-5-6")).toBe(slugs.indexOf("claude-opus-5-5") + 1);

    const opus56 = models.find((model) => model.slug === "claude-opus-5-6");
    const opus55 = models.find((model) => model.slug === "claude-opus-5-5");
    expect(opus56?.slug).toBe("claude-opus-5-6");
    expect(opus56?.name).toBe("Claude Opus 5.6");
    expect(opus56?.efforts).toEqual(opus55?.efforts);
    expect(opus56?.defaultEffort).toBe(opus55?.defaultEffort);
    expect(opus55?.isDefault).toBe(true);
    expect(opus56?.isDefault).toBeUndefined();
  });

  it("exposes Claude Opus 5.6 in the initial provider snapshot", () => {
    const snapshot = initialProbingSnapshot({
      id: ProviderId.make("claude"),
      kind: "claude",
      name: "Claude Code",
      enabled: true,
      binaryPath: "",
      launchArgs: "",
      isBuiltIn: true,
    });
    expect(snapshot.models.map((model) => model.slug)).toContain("claude-opus-5-6");
  });
});
