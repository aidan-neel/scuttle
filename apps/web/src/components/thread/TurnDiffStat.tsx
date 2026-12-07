import type { ThreadCheckpoint } from "@scuttle/contracts";
import { cn } from "@/lib/utils";

export type DiffBlock = "add" | "remove" | "none";

const BLOCK_COUNT = 5;

const BLOCK_CLASS: Record<DiffBlock, string> = {
  add: "bg-(--diff-stat-add)",
  remove: "bg-(--diff-stat-remove)",
  none: "bg-fg/15",
};

export interface DiffSlot {
  readonly slot: number;
  readonly kind: DiffBlock;
}

const slots = (kindAt: (slot: number) => DiffBlock): ReadonlyArray<DiffSlot> =>
  Array.from({ length: BLOCK_COUNT }, (_, slot) => ({ slot, kind: kindAt(slot) }));

export const diffBlocks = (insertions: number, deletions: number): ReadonlyArray<DiffSlot> => {
  const total = insertions + deletions;
  if (total === 0) return slots(() => "none");

  const rounded = Math.round((BLOCK_COUNT * insertions) / total);
  const atLeastOne = insertions > 0 ? Math.max(1, rounded) : rounded;
  const adds = deletions > 0 ? Math.min(BLOCK_COUNT - 1, atLeastOne) : atLeastOne;

  return slots((slot) => (slot < adds ? "add" : "remove"));
};

export function TurnDiffStat({ checkpoint }: { readonly checkpoint: ThreadCheckpoint }) {
  const { insertions, deletions, filesChanged } = checkpoint;
  const files = filesChanged === 1 ? "1 file" : `${filesChanged} files`;

  return (
    <span
      title={`Checkpoint #${checkpoint.ordinal} · ${files} changed in this turn`}
      className="inline-flex h-7 items-center gap-2.5 rounded-full bg-fg/[0.025] px-2.5 shadow-raised"
    >
      <span className="flex items-center gap-1.5 font-mono text-meta font-medium tabular-nums">
        <span className={insertions === 0 ? "text-fg-faint" : "text-(--diff-stat-add)"}>
          +{insertions}
        </span>
        <span className={deletions === 0 ? "text-fg-faint" : "text-(--diff-stat-remove)"}>
          −{deletions}
        </span>
      </span>
      <span aria-hidden className="flex items-center gap-0.5">
        {diffBlocks(insertions, deletions).map(({ slot, kind }) => (
          <span
            key={slot}
            data-diff-block={kind}
            className={cn("size-[7px] rounded-xs", BLOCK_CLASS[kind])}
          />
        ))}
      </span>
      <span aria-hidden className="h-3 w-px bg-edge-strong" />
      <span className="text-meta text-fg-muted">{files}</span>
    </span>
  );
}
