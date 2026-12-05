import { describe, expect, test } from "bun:test";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { activeRowIndex, pickerRows } from "../../../src/components/home/modelPickerRows.ts";
import { ALL_FILTER, buildModelEntries, buildPickerView } from "../../../src/lib/modelGrouping.ts";

const ROUTER: ProviderSnapshot = {
  id: ProviderId.make("router"),
  kind: "opencode",
  name: "router",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [
    { slug: "local-model", name: "Local", efforts: [] },
    { slug: "anthropic/claude-sonnet", name: "Claude Sonnet", efforts: [] },
    { slug: "openai/gpt-6", name: "GPT-6", efforts: [] },
    { slug: "openai/gpt-6-mini", name: "GPT-6 Mini", efforts: [] },
  ],
  checkedAt: "2026-12-04T00:00:00.000Z",
};

const ENTRIES = buildModelEntries([ROUTER]);

const viewWith = (favorites: ReadonlyArray<string>, normalizedQuery = "") =>
  buildPickerView({
    providers: [ROUTER],
    entries: ENTRIES,
    favorites,
    harnessFilter: ALL_FILTER,
    upstreamFilter: ALL_FILTER,
    normalizedQuery,
  });

const keyOf = (slug: string) => `router::${slug}`;

describe("pickerRows", () => {
  test("lists favorites first, then loose models, then only the open groups", () => {
    const view = viewWith([keyOf("openai/gpt-6")]);
    const rows = pickerRows({
      favoriteEntries: view.favoriteEntries,
      sections: view.sections,
      isGroupOpen: (group) => group.upstream.label === "OpenAI",
    });

    expect(rows.map((row) => row.key)).toEqual([
      `favorite|${keyOf("openai/gpt-6")}`,
      `list|${keyOf("local-model")}`,
      `list|${keyOf("openai/gpt-6")}`,
      `list|${keyOf("openai/gpt-6-mini")}`,
    ]);
  });
});

describe("activeRowIndex", () => {
  const view = viewWith([keyOf("openai/gpt-6")]);
  const rows = pickerRows({
    favoriteEntries: view.favoriteEntries,
    sections: view.sections,
    isGroupOpen: () => true,
  });

  test("starts on the current model when there is no query", () => {
    expect(activeRowIndex(rows, null, keyOf("anthropic/claude-sonnet"), false)).toBe(2);
  });

  test("starts on the first row while a query is typed", () => {
    expect(activeRowIndex(rows, null, keyOf("anthropic/claude-sonnet"), true)).toBe(0);
  });

  test("keeps the row the user moved to", () => {
    const active = { key: `list|${keyOf("openai/gpt-6")}`, entryKey: keyOf("openai/gpt-6") };

    expect(activeRowIndex(rows, active, keyOf("local-model"), false)).toBe(3);
  });

  test("follows the same model to its other row when the highlighted copy disappears", () => {
    const active = { key: `favorite|${keyOf("openai/gpt-6")}`, entryKey: keyOf("openai/gpt-6") };
    const unfavorited = viewWith([]);
    const remaining = pickerRows({
      favoriteEntries: unfavorited.favoriteEntries,
      sections: unfavorited.sections,
      isGroupOpen: () => true,
    });

    expect(remaining[activeRowIndex(remaining, active, "", false)]?.key).toBe(
      `list|${keyOf("openai/gpt-6")}`,
    );
  });

  test("has no active row when nothing is listed", () => {
    expect(activeRowIndex([], null, keyOf("local-model"), false)).toBe(-1);
  });
});
