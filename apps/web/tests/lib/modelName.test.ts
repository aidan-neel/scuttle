/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { formatModelSlug, modelLabel } from "../../src/lib/modelName.ts";

describe("formatModelSlug", () => {
  test.each([
    ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-opus-4-6-20260112", "Claude Opus 4.6"],
    ["gpt-5-4", "GPT-5.4"],
    ["gpt-5.4-mini", "GPT-5.4 Mini"],
    ["gemini-3-pro", "Gemini 3 Pro"],
    ["muse-ember-1.1", "Muse Ember 1.1"],
    ["anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["default", "Default"],
  ])("reads %s as %s", (slug, name) => {
    expect(formatModelSlug(slug)).toBe(name);
  });
});

describe("modelLabel", () => {
  const provider = (models: ReadonlyArray<{ slug: string; name: string }>): ProviderSnapshot => ({
    id: ProviderId.make("claude"),
    kind: "claude",
    name: "Claude Code",
    enabled: true,
    status: "ready",
    binaryPath: "claude",
    launchArgs: "",
    checkedAt: "2026-12-06T10:00:00.000Z",
    models: models.map((model) => ({ ...model, efforts: [] })),
  });

  test("prefers the catalog's own name", () => {
    const providers = [provider([{ slug: "claude-opus-5-5", name: "Opus 5.5" }])];

    expect(modelLabel(providers, "claude-opus-5-5")).toBe("Opus 5.5");
  });

  test("formats the slug when the catalog misses the model or only repeats its slug", () => {
    const providers = [provider([{ slug: "muse-ember-1.1", name: "muse-ember-1.1" }])];

    expect(modelLabel(providers, "claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelLabel(providers, "muse-ember-1.1")).toBe("Muse Ember 1.1");
  });
});
