import { X as XIcon } from "@mynaui/icons-react";
import type { ModelSelection } from "@scuttle/contracts";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

/** A model picker that can go back to nothing picked, which reads as `fallback`. */
export function OptionalModelPicker({
  selection,
  fallback,
  side,
  onChange,
}: {
  readonly selection: ModelSelection | null;
  readonly fallback: string;
  readonly side: "top" | "bottom";
  readonly onChange: (selection: ModelSelection | null) => void;
}) {
  const providers = useWorkspaceSelector((state) => state.providers);

  return (
    <div className="flex min-w-0 items-center gap-1">
      {selection !== null && (
        <Button
          type="button"
          tabIndex={0}
          variant="ghost"
          size="icon-sm"
          tooltip={fallback}
          aria-label={fallback}
          onClick={() => onChange(null)}
        >
          <Icon icon={XIcon} />
        </Button>
      )}
      <ModelPicker
        providers={providers}
        selection={selection}
        onChange={onChange}
        placeholder={fallback}
        variant="field"
        side={side}
        align="end"
      />
    </div>
  );
}
