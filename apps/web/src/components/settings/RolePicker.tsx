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
    <div className="flex min-w-0 items-center gap-2">
      <div className="flex w-44 min-w-0 rounded-control border border-edge bg-fg/[0.025] [&>button]:w-full [&>button]:justify-between">
        <ModelPicker
          label={label + " model"}
          showEffort={false}
          variant="field"
          providers={providers}
          selection={selection}
          placeholder="Bot default"
          onChange={onChange}
        />
      </div>
      <div className="flex w-21 shrink-0 items-center justify-start">
        {selection && efforts.length > 0 ? (
          <Picker<EffortLevel | "default">
            label={label + " effort"}
            value={selection.effort ?? "default"}
            options={[
              { value: "default", label: "Default" },
              ...efforts.map((value) => ({ value, label: EFFORT_LABELS[value] })),
            ]}
            onValueChange={changeEffort}
            variant="ghost"
          />
        ) : (
          <span className="pl-2 text-label text-fg-muted">
            {selection?.effort ? EFFORT_LABELS[selection.effort] : null}
          </span>
        )}
      </div>
    </div>
  );
}
