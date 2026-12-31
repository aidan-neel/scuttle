import { ArrowRight as ArrowRightIcon } from "@mynaui/icons-react";
import type {
  ApplyModelStackPresetInput,
  ModelStackPresetId,
  ModelStackPresets,
  ModelTierConfig,
  ProviderSnapshot,
} from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ChoiceList } from "@/components/ui/ChoiceList.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MorphHeight } from "@/components/ui/MorphHeight.tsx";
import { SettingsGroup, StatusPill } from "../primitives.tsx";
import { ModelSeat } from "./ModelSeat.tsx";
import {
  accountSwitchLabel,
  PRESET_LABEL,
  type PresetRow,
  presetRows,
  presetUse,
} from "./presetPreview.ts";

export function PresetsGroup({
  presets: { presets, applied, canRestore },
  current,
  providers,
  busy,
  onChange,
}: {
  readonly presets: ModelStackPresets;
  /** The global stack in effect. Empty while the stack is off. */
  readonly current: ModelTierConfig;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly busy: boolean;
  readonly onChange: (input: ApplyModelStackPresetInput) => void;
}) {
  const [picked, setPicked] = useState<ModelStackPresetId | null>(null);
  const shown =
    presets.find((preset) => preset.id === (picked ?? applied?.id ?? presets[0]?.id)) ?? presets[0];
  if (shown === undefined) return null;

  const use = presetUse(applied, shown.id);

  return (
    <SettingsGroup
      title="Preset"
      action={
        canRestore ? (
          <Button
            tabIndex={0}
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onChange({ kind: "restore" })}
          >
            Restore previous stack
          </Button>
        ) : undefined
      }
      className="p-1"
    >
      <ChoiceList
        label="Preset"
        value={shown.id}
        options={presets.map(({ id }) => ({ value: id, ...PRESET_LABEL[id] }))}
        onValueChange={setPicked}
        nameClassName="w-36"
      />
      <MorphHeight>
        <section aria-label={`${PRESET_LABEL[shown.id].name} models`} className="px-3 pt-4 pb-2">
          <dl className="flex flex-col gap-2.5 text-label">
            {presetRows(shown, current).map((row) => (
              <PreviewRow key={row.key} label={row.label}>
                <SeatChange row={row} providers={providers} />
              </PreviewRow>
            ))}
            <PreviewRow label="Switch accounts">
              <span className="text-fg-secondary">{accountSwitchLabel(shown)}</span>
            </PreviewRow>
            {shown.policy.escalateOnFailedChecks && (
              <PreviewRow label="Failed checks">
                <span className="text-fg-secondary">Retry one tier up</span>
              </PreviewRow>
            )}
          </dl>
          <div className="mt-4 flex min-h-7 items-center justify-end gap-2.5">
            {use === "edited" && <StatusPill tone="neutral">Edited</StatusPill>}
            {use === "in-use" ? (
              <StatusPill tone="success">In use</StatusPill>
            ) : (
              <Button
                tabIndex={0}
                variant="primary"
                disabled={busy}
                onClick={() => onChange({ kind: "apply", preset: shown.id })}
              >
                {use === "edited" ? "Reset to preset" : "Apply"}
              </Button>
            )}
          </div>
        </section>
      </MorphHeight>
    </SettingsGroup>
  );
}

function PreviewRow({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-x-3">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function SeatChange({
  row,
  providers,
}: {
  readonly row: PresetRow;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
}) {
  const seats = (list: PresetRow["next"], className: string) =>
    list.length === 0 ? (
      <span className="text-fg-muted">None</span>
    ) : (
      list.map((seat, index) => (
        <ModelSeat key={index} seat={seat} providers={providers} className={className} />
      ))
    );

  return (
    <div
      data-changed={row.replaces !== null}
      className="flex flex-wrap items-center gap-x-4 gap-y-1.5"
    >
      {row.replaces !== null && (
        <>
          <span className="sr-only">Now</span>
          {seats(row.replaces, "text-fg-muted opacity-70")}
          <Icon icon={ArrowRightIcon} label="becomes" className="size-3.5 text-fg-muted" />
        </>
      )}
      {seats(row.next, "text-fg")}
    </div>
  );
}
