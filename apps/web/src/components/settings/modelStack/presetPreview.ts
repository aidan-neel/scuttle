import {
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelStackPresetId,
  type ModelStackPresetPreview,
  type ModelStackPresets,
  type ModelTierConfig,
  type ModelTierSize,
} from "@scuttle/contracts";

export const PRESET_LABEL: Record<
  ModelStackPresetId,
  { readonly name: string; readonly description: string }
> = {
  "best-quality": {
    name: "Best Quality",
    description: "Frontier models, reviewed by another vendor",
  },
  "stretch-quotas": {
    name: "Stretch My Quotas",
    description: "Lighter workers, spread across your accounts",
  },
  "fast-cheap": {
    name: "Fast & Cheap",
    description: "Small models first, a stronger one when checks fail",
  },
};

export const TIER_LABEL: Record<ModelTierSize, string> = {
  medium: "Medium",
  high: "High",
  ultra: "Ultra",
};

type Seats = ReadonlyArray<ModelSelection>;

export interface PresetRow {
  readonly key: ModelTierSize | "panel" | "council";
  readonly label: string;
  readonly next: Seats;
  /** What the preset replaces. Null where nothing changes or nothing was set. */
  readonly replaces: Seats | null;
}

const sameSeats = (a: Seats, b: Seats) =>
  a.length === b.length &&
  a.every((seat, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      seat.providerId === other.providerId &&
      seat.model === other.model &&
      seat.effort === other.effort
    );
  });

/** What each role runs on under the preset, beside what it runs on now. */
export const presetRows = (
  preset: ModelStackPresetPreview,
  current: ModelTierConfig,
): ReadonlyArray<PresetRow> => {
  const row = (
    key: PresetRow["key"],
    label: string,
    next: Seats,
    now: Seats,
  ): ReadonlyArray<PresetRow> =>
    next.length === 0 && now.length === 0
      ? []
      : [{ key, label, next, replaces: now.length === 0 || sameSeats(next, now) ? null : now }];
  const single = (selection: ModelSelection | undefined): Seats =>
    selection === undefined ? [] : [selection];

  return [
    ...MODEL_TIER_SIZES.flatMap((size) =>
      row(size, TIER_LABEL[size], single(preset.config[size]), single(current[size])),
    ),
    ...row("panel", "Review", preset.config.panel ?? [], current.panel ?? []),
    ...row("council", "Council", preset.config.council ?? [], current.council ?? []),
  ];
};

export const accountSwitchLabel = ({ policy, quotaPools }: ModelStackPresetPreview): string => {
  if (quotaPools < 2) return "Needs a second account";
  return policy.moveAtUsedPercent === null
    ? "When a limit is reached"
    : `At ${policy.moveAtUsedPercent}% used`;
};

export type PresetUse = "in-use" | "edited" | "available";

export const presetUse = (
  applied: ModelStackPresets["applied"],
  id: ModelStackPresetId,
): PresetUse => {
  if (applied?.id !== id) return "available";
  return applied.edited ? "edited" : "in-use";
};
