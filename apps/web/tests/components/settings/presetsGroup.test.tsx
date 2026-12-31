import { describe, expect, test } from "bun:test";
import type {
  ModelSelection,
  ModelStackPresetPreview,
  ModelStackPresets,
  ModelTierConfig,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { PresetsGroup } from "../../../src/components/settings/modelStack/PresetsGroup.tsx";
import {
  accountSwitchLabel,
  presetRows,
  presetUse,
} from "../../../src/components/settings/modelStack/presetPreview.ts";

const seat = (providerKind: "claude" | "codex", model: string): ModelSelection => ({
  providerId: ProviderId.make(providerKind),
  providerKind,
  model,
  effort: "high",
});
const OPUS = seat("claude", "claude-opus-5-6");
const HAIKU = seat("claude", "claude-haiku-5-5");
const GPT = seat("codex", "gpt-6.3-astra");

const preset = (
  id: ModelStackPresetPreview["id"],
  config: ModelTierConfig,
  over: Partial<ModelStackPresetPreview> = {},
): ModelStackPresetPreview => ({
  id,
  config,
  policy: { moveAtUsedPercent: null, minSeatRemainingPercent: 0, escalateOnFailedChecks: false },
  quotaPools: 2,
  ...over,
});

const BEST = preset("best-quality", { medium: OPUS, high: OPUS, panel: [OPUS, GPT] });
const STRETCH = preset(
  "stretch-quotas",
  { medium: HAIKU, high: OPUS },
  { policy: { moveAtUsedPercent: 88, minSeatRemainingPercent: 12, escalateOnFailedChecks: false } },
);
const FAST = preset(
  "fast-cheap",
  { medium: HAIKU, high: HAIKU, ultra: OPUS },
  { policy: { moveAtUsedPercent: null, minSeatRemainingPercent: 0, escalateOnFailedChecks: true } },
);

const render = (applied: ModelStackPresets["applied"], current: ModelTierConfig = {}) =>
  renderToStaticMarkup(
    <PresetsGroup
      presets={{ presets: [BEST, STRETCH, FAST], applied, canRestore: applied !== null }}
      current={current}
      providers={[]}
      busy={false}
      onChange={() => undefined}
    />,
  );

describe("preset preview", () => {
  test("marks only the roles a preset would change", () => {
    const rows = presetRows(BEST, { medium: HAIKU, high: OPUS });
    expect(rows.map((row) => [row.key, row.replaces])).toEqual([
      ["medium", [HAIKU]],
      ["high", null],
      ["panel", null],
    ]);
  });

  test("shows a role the preset clears", () => {
    const council = presetRows(STRETCH, { council: [OPUS, GPT] }).find(
      (row) => row.key === "council",
    );
    expect(council).toMatchObject({ next: [], replaces: [OPUS, GPT] });
  });

  test("treats an effort change as a change", () => {
    const [medium] = presetRows(BEST, { medium: { ...OPUS, effort: "low" } });
    expect(medium?.replaces).toEqual([{ ...OPUS, effort: "low" }]);
  });

  test("says when accounts switch, and when there is nothing to switch to", () => {
    expect(accountSwitchLabel(STRETCH)).toBe("At 88% used");
    expect(accountSwitchLabel(BEST)).toBe("When a limit is reached");
    expect(accountSwitchLabel({ ...STRETCH, quotaPools: 1 })).toBe("Needs a second account");
  });

  test("tells an edited preset from one in use", () => {
    expect(presetUse(null, "fast-cheap")).toBe("available");
    expect(presetUse({ id: "fast-cheap", edited: false }, "fast-cheap")).toBe("in-use");
    expect(presetUse({ id: "fast-cheap", edited: true }, "fast-cheap")).toBe("edited");
    expect(presetUse({ id: "fast-cheap", edited: true }, "best-quality")).toBe("available");
  });
});

describe("PresetsGroup", () => {
  test("previews the first preset before anything is applied", () => {
    const html = render(null, { medium: HAIKU, high: OPUS });
    expect(html).toContain('aria-label="Best Quality models"');
    expect(html).toContain("Stretch My Quotas");
    expect(html).toContain("Fast &amp; Cheap");
    expect(html.match(/aria-label="becomes"/g)).toHaveLength(1);
    expect(html).toContain(">Apply<");
    expect(html).not.toContain("Restore previous stack");
  });

  test("opens on the applied preset with its escalation rule and a way back", () => {
    const html = render({ id: "fast-cheap", edited: false }, FAST.config);
    expect(html).toContain('aria-label="Fast &amp; Cheap models"');
    expect(html).toContain("Retry one tier up");
    expect(html).toContain("In use");
    expect(html).toContain("Restore previous stack");
    expect(html).not.toContain(">Apply<");
  });

  test("offers to reset an edited preset", () => {
    const html = render({ id: "best-quality", edited: true }, { medium: HAIKU });
    expect(html).toContain("Edited");
    expect(html).toContain("Reset to preset");
  });
});
