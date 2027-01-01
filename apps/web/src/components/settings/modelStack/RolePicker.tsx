import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { cn } from "@/lib/utils.ts";

export function RolePicker({
  label,
  providers,
  selection,
  onChange,
  align = "end",
}: {
  readonly label: string;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly selection: ModelSelection | null;
  readonly onChange: (selection: ModelSelection) => void;
  readonly align?: "start" | "end";
}) {
  return (
    <div
      role="group"
      aria-label={`${label} model`}
      className={cn("flex min-w-0", align === "end" && "justify-end")}
    >
      <ModelPicker
        variant="field"
        side="bottom"
        align={align}
        providers={providers}
        selection={selection}
        placeholder="Thread model"
        onChange={onChange}
      />
    </div>
  );
}
