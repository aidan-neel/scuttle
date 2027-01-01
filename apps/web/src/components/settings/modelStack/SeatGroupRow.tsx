import type { ModelSelection, ModelTierSource, ProviderSnapshot } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { SettingsRow } from "../primitives.tsx";
import { ModelSeat } from "./ModelSeat.tsx";
import { SeatGroupDialog } from "./SeatGroupDialog.tsx";
import type { SeatGroup } from "./seatGroups.ts";
import { InheritedChip, inheritedSourceLabel, type StackScopeKind } from "./stackInheritance.tsx";

export function SeatGroupRow({
  group,
  title,
  description,
  seats,
  source,
  scopeKind,
  projectName,
  overridden,
  providers,
  fallbackSelection,
  onChange,
  onReset,
}: {
  readonly group: SeatGroup;
  readonly title: string;
  readonly description: string;
  readonly seats: ReadonlyArray<ModelSelection>;
  readonly source: ModelTierSource | null;
  readonly scopeKind: StackScopeKind;
  readonly projectName: string | undefined;
  readonly overridden: boolean;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly fallbackSelection: ModelSelection;
  readonly onChange: (next: ReadonlyArray<ModelSelection>) => void;
  readonly onReset: () => void;
}) {
  const inheritedFrom =
    source === null ? null : inheritedSourceLabel(source, scopeKind, projectName);
  const [draft, setDraft] = useState<ReadonlyArray<ModelSelection> | null>(null);

  return (
    <>
      <SettingsRow
        title={
          <span className="flex min-w-0 items-center gap-2">
            {title}
            {inheritedFrom && <InheritedChip source={inheritedFrom} />}
          </span>
        }
        description={
          <>
            {description}
            {seats.length > 0 && (
              <ol aria-label={title + " seats"} className="mt-2.5 flex flex-wrap gap-1.5">
                {seats.map((seat, index) => (
                  <li key={index} className="max-w-full min-w-0">
                    <ModelSeat
                      seat={seat}
                      providers={providers}
                      className="h-6 max-w-full rounded-chip bg-fg/7 px-2 text-label text-fg-secondary"
                    />
                  </li>
                ))}
              </ol>
            )}
          </>
        }
        control={
          <Button
            variant="secondary"
            size="sm"
            aria-label={(seats.length ? "Edit " : "Set up ") + title}
            onClick={() => setDraft(seats)}
          >
            {seats.length ? "Edit" : "Set up"}
          </Button>
        }
      />
      <SeatGroupDialog
        group={group}
        title={title}
        description={description}
        draft={draft}
        inheritedFrom={inheritedFrom}
        overridden={overridden}
        resetLabel={scopeKind === "global" ? "Clear group" : "Reset override"}
        providers={providers}
        fallbackSelection={fallbackSelection}
        onDraftChange={setDraft}
        onSave={(next) => {
          onChange(next);
          setDraft(null);
        }}
        onReset={() => {
          onReset();
          setDraft(null);
        }}
        onClose={() => setDraft(null)}
      />
    </>
  );
}
