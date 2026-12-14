import type { EffortLevel, ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { EFFORT_LABELS } from "@/lib/format.ts";

export function RolePicker({
  label,
  providers,
  selection,
  onChange,
}: {
  readonly label: string;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly selection: ModelSelection | null;
  readonly onChange: (selection: ModelSelection) => void;
}) {
  const provider = providers.find((item) => item.id === selection?.providerId);
  const model = provider?.models.find((item) => item.slug === selection?.model);
  const efforts = model?.efforts ?? [];

  function changeEffort(value: EffortLevel | "default") {
    if (!selection) return;
    const { effort: _, ...rest } = selection;
    onChange(value === "default" ? rest : { ...rest, effort: value });
  }

  return (
    <div className="flex h-8 w-64 max-w-full min-w-0 items-center gap-0.5 rounded-control bg-fg/[0.03] p-0.5 shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <div className="flex min-w-0 flex-1 [&>button]:w-full [&>button>:last-child]:ml-auto">
        <ModelPicker
          label={label + " model"}
          showEffort={false}
          variant="field"
          providers={providers}
          selection={selection}
          placeholder="Head default"
          onChange={onChange}
        />
      </div>
      {selection && efforts.length > 0 ? (
        <>
          <span aria-hidden className="h-4 w-px shrink-0 bg-line" />
          <Picker<EffortLevel | "default">
            label={label + " effort"}
            value={selection.effort ?? "default"}
            options={[
              { value: "default", label: "Default" },
              ...efforts.map((value) => ({ value, label: EFFORT_LABELS[value] })),
            ]}
            onValueChange={changeEffort}
            variant="ghost"
            className="h-7"
          />
        </>
      ) : (
        selection?.effort && (
          <span className="shrink-0 px-2 text-label text-fg-muted">
            {EFFORT_LABELS[selection.effort]}
          </span>
        )
      )}
    </div>
  );
}
