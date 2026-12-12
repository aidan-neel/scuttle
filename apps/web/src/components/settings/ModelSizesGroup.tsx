import { X as XIcon } from "@mynaui/icons-react";
import {
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ModelTierConfig,
  type ModelTierSize,
  type ProviderSnapshot,
  type ResolvedModelTiers,
  slotValue,
} from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { StackScopeKind } from "./ModelStackSection.tsx";
import { SettingsGroup } from "./primitives.tsx";
import { inheritedSourceLabel } from "./SeatGroupRow.tsx";

const SIZE_INFO: Record<ModelTierSize, { readonly label: string; readonly description: string }> = {
  nano: { label: "Nano", description: "Fast lookups and quick checks" },
  small: { label: "Small", description: "Routine edits and test runs" },
  medium: { label: "Medium", description: "Everyday coding tasks" },
  large: { label: "Large", description: "Multi-file work and debugging" },
  xlarge: { label: "Extra Large", description: "Hard architecture and deep fixes" },
  max: { label: "Max", description: "Heaviest reasoning" },
  design: { label: "Design", description: "UI and visual design" },
};

export const withAllModelSizes = (
  layer: ModelTierConfig,
  selection: ModelSelection,
): ModelTierConfig => ({
  ...layer,
  nano: selection,
  small: selection,
  medium: selection,
  large: selection,
  xlarge: selection,
  max: selection,
  design: selection,
});

const sameSelection = (a: ModelSelection, b: ModelSelection) =>
  a.providerId === b.providerId &&
  a.model === b.model &&
  a.effort === b.effort &&
  a.helperModels === b.helperModels;

const sharedSelection = (resolved: ResolvedModelTiers): ModelSelection | null => {
  const [first, ...rest] = MODEL_TIER_SIZES.map((size) => slotValue(resolved.sizes[size]));
  if (first === undefined) return null;
  return rest.every((value) => value !== undefined && sameSelection(value, first)) ? first : null;
};

interface ModelSizesGroupProps {
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly layer: ModelTierConfig;
  readonly resolved: ResolvedModelTiers;
  readonly scopeKind: StackScopeKind;
  readonly projectName: string | undefined;
  readonly onSizeChange: (size: ModelTierSize, next: ModelSelection | undefined) => void;
  readonly onBatch?: (layer: ModelTierConfig) => void;
  readonly onSetAll: (next: ModelSelection) => void;
}

export function ModelSizesGroup({
  providers,
  layer,
  resolved,
  scopeKind,
  projectName,
  onSizeChange,
  onBatch,
  onSetAll,
}: ModelSizesGroupProps) {
  const [selected, setSelected] = useState<ReadonlyArray<ModelTierSize>>([]);
  const apply = (selection: ModelSelection | undefined) => {
    if (!onBatch || !selected.length) return;
    const next = { ...layer };
    for (const size of selected) {
      if (selection) next[size] = selection;
      else delete next[size];
    }
    onBatch(next);
    setSelected([]);
  };
  return (
    <SettingsGroup
      title="Model sizes"
      action={
        <div className="flex items-center gap-1">
          {selected.length > 0 ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
                Cancel
              </Button>
              <Button variant="ghost" size="sm" onClick={() => apply(undefined)}>
                {scopeKind === "global" ? "Clear" : "Reset"} {selected.length}
              </Button>
            </>
          ) : (
            <span className="text-meta text-fg-muted">Set all sizes</span>
          )}
          <ModelPicker
            providers={providers}
            selection={selected.length ? null : sharedSelection(resolved)}
            placeholder={selected.length ? "Set " + selected.length + " selected" : "Choose model"}
            side="bottom"
            align="end"
            onChange={selected.length ? apply : onSetAll}
          />
        </div>
      }
    >
      {MODEL_TIER_SIZES.map((size, index) => {
        const info = SIZE_INFO[size];
        const slot = resolved.sizes[size];
        const inheritedTag =
          slot.kind === "set" ? inheritedSourceLabel(slot.source, scopeKind, projectName) : null;
        return (
          <div
            key={size}
            className="flex min-h-13 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2.5"
          >
            {onBatch && (
              <input
                type="checkbox"
                aria-label={"Select " + info.label}
                className="size-3.5 cursor-pointer accent-primary"
                checked={selected.includes(size)}
                onChange={() =>
                  setSelected(
                    selected.includes(size)
                      ? selected.filter((item) => item !== size)
                      : [...selected, size],
                  )
                }
              />
            )}
            <div className="min-w-0 flex-1 basis-40">
              <div className="flex items-center gap-2">
                <span className="text-body text-fg">{info.label}</span>
                {size !== "design" && (
                  <span aria-hidden className="flex h-3 items-end gap-0.5">
                    {MODEL_TIER_SIZES.slice(0, -1).map((step, i) => (
                      <span
                        key={step}
                        style={{ height: 4 + i * 1.5 }}
                        className={
                          i <= index
                            ? "w-0.5 rounded-full bg-fg-muted"
                            : "w-0.5 rounded-full bg-fg/10"
                        }
                      />
                    ))}
                  </span>
                )}
                {inheritedTag !== null && (
                  <span className="rounded-chip bg-fg/6 px-1.5 py-0.5 text-meta text-fg-muted">
                    {inheritedTag}
                  </span>
                )}
              </div>
              <div className="text-label text-fg-muted">{info.description}</div>
            </div>
            <div
              className={`flex min-w-0 max-w-full items-center gap-1 rounded-control ${inheritedTag ? "opacity-75 hover:opacity-100" : ""}`}
            >
              <ModelPicker
                providers={providers}
                selection={slotValue(slot) ?? null}
                placeholder="Bot default"
                variant="field"
                align="end"
                onChange={(next) => onSizeChange(size, next)}
              />
              {layer[size] !== undefined && (
                <button
                  type="button"
                  tabIndex={0}
                  aria-label={`Reset ${size}`}
                  title={scopeKind === "global" ? `Clear ${size}` : `Reset ${size} to inherited`}
                  onClick={() => onSizeChange(size, undefined)}
                  className="flex size-6 cursor-pointer items-center justify-center rounded-chip text-fg-faint outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
                >
                  <Icon icon={XIcon} className="size-[0.8125rem]" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </SettingsGroup>
  );
}
