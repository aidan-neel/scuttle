import type { ModelSelection, ModelTierSource, ProviderSnapshot } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ProviderMarkLogo } from "@/components/ui/AcpAgentLogo.tsx";
import { EFFORT_LABELS } from "@/lib/format.ts";
import { SettingsRow } from "./primitives.tsx";
import { SeatGroupDialog } from "./SeatGroupDialog.tsx";
import type { SeatGroup } from "./seatGroups.ts";
import { InheritedChip, inheritedSourceLabel, type StackScopeKind } from "./stackInheritance.tsx";

function SeatChip({
  seat,
  providers,
}: {
  readonly seat: ModelSelection;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
}) {
  const provider = providers.find((p) => p.id === seat.providerId);
  const name = provider?.models.find((m) => m.slug === seat.model)?.name ?? seat.model;
  return (
    <li className="inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-chip bg-fg/[0.04] px-2 text-label text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <ProviderMarkLogo
        kind={seat.providerKind}
        acpAgentId={provider?.acpAgentId}
        {...(provider?.name ? { name: provider.name } : {})}
        className="size-3"
      />
      <span className="truncate">{name}</span>
      {seat.effort && <span className="shrink-0 text-fg-faint">{EFFORT_LABELS[seat.effort]}</span>}
    </li>
  );
}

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
                  <SeatChip key={index} seat={seat} providers={providers} />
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
