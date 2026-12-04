import type { HarnessSection, ModelEntry, UpstreamGroup } from "@/lib/modelGrouping.ts";

export interface PickerRow {
  readonly key: string;
  readonly entry: ModelEntry;
}

export interface ActiveRow {
  readonly key: string;
  readonly entryKey: string;
}

interface PickerRowsInput {
  readonly favoriteEntries: ReadonlyArray<ModelEntry>;
  readonly sections: ReadonlyArray<HarnessSection>;
  readonly isGroupOpen: (group: UpstreamGroup) => boolean;
}

const rowsOf = (zone: string, entries: ReadonlyArray<ModelEntry>): ReadonlyArray<PickerRow> =>
  entries.map((entry) => ({ key: `${zone}|${entry.key}`, entry }));

export function pickerRows({
  favoriteEntries,
  sections,
  isGroupOpen,
}: PickerRowsInput): ReadonlyArray<PickerRow> {
  const listed = sections.flatMap((section) =>
    section.kind === "flat"
      ? section.entries
      : [
          ...section.loose,
          ...section.groups.flatMap((group) => (isGroupOpen(group) ? group.entries : [])),
        ],
  );

  return [...rowsOf("favorite", favoriteEntries), ...rowsOf("list", listed)];
}

export function activeRowIndex(
  rows: ReadonlyArray<PickerRow>,
  active: ActiveRow | null,
  currentKey: string,
  hasQuery: boolean,
): number {
  if (rows.length === 0) return -1;

  if (active !== null) {
    const kept = rows.findIndex((row) => row.key === active.key);
    if (kept >= 0) return kept;

    const moved = rows.findIndex((row) => row.entry.key === active.entryKey);
    if (moved >= 0) return moved;
  }

  const current = hasQuery ? -1 : rows.findIndex((row) => row.entry.key === currentKey);

  return Math.max(current, 0);
}
