import { describe, expect, test } from "bun:test";
import type { ProviderModel } from "@scuttle/contracts";
import {
  ALL_UPSTREAMS,
  filterIndexedModels,
  filterModels,
  indexModelCatalog,
  upstreamGroups,
} from "../../../src/components/settings/modelCatalog.ts";

const MODELS: ReadonlyArray<ProviderModel> = [
  {
    slug: "anthropic/claude-opus-5-5",
    name: "Anthropic: Claude Opus 5.5",
    isDefault: true,
    efforts: ["low", "medium", "high"],
    defaultEffort: "high",
  },
  {
    slug: "anthropic/claude-sonnet-5-5",
    name: "Anthropic: Claude Sonnet 5.5",
    efforts: ["low", "medium", "high"],
    defaultEffort: "high",
  },
  {
    slug: "openai/gpt-6",
    name: "OpenAI: GPT-6",
    efforts: ["low", "medium", "high"],
    defaultEffort: "high",
  },
  {
    slug: "local-custom",
    name: "Local Custom",
    efforts: [],
  },
];

describe("modelCatalog indexing and filtering", () => {
  test("groups upstreams by descending count with unprefixed models last", () => {
    expect(upstreamGroups(MODELS)).toEqual([
      { id: "Anthropic", label: "Anthropic", count: 2 },
      { id: "OpenAI", label: "OpenAI", count: 1 },
      { id: "", label: "Other", count: 1 },
    ]);
  });

  test("caches catalog index per provider and model array reference", () => {
    const first = indexModelCatalog("opencode", MODELS);
    const second = indexModelCatalog("opencode", MODELS);
    const otherProvider = indexModelCatalog("copilot", MODELS);
    expect(second).toBe(first);
    expect(otherProvider).not.toBe(first);
    expect(first.entries[0]?.key).toBe("opencode::anthropic/claude-opus-5-5");
    expect(first.entries[0]?.displayName).toBe("Claude Opus 5.5");
    expect(otherProvider.entries[0]?.key).toBe("copilot::anthropic/claude-opus-5-5");
  });

  test("filters indexed models by upstream and query across name, slug, and upstream label", () => {
    const { entries } = indexModelCatalog("opencode", MODELS);

    expect(filterIndexedModels(entries, { query: "", upstream: ALL_UPSTREAMS })).toBe(entries);
    expect(
      filterIndexedModels(entries, { query: "sonnet", upstream: "Anthropic" }).map(
        (entry) => entry.model.slug,
      ),
    ).toEqual(["anthropic/claude-sonnet-5-5"]);
    expect(
      filterModels(MODELS, { query: "other", upstream: ALL_UPSTREAMS }).map((model) => model.slug),
    ).toEqual(["local-custom"]);
  });
});
