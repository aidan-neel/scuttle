import { DangerTriangle as DangerIcon } from "@mynaui/icons-react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export type PillState = "ready" | "dirty" | "missing" | "busy";

export function LocationPill({
  icon,
  label,
  prefix,
  state = "ready",
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly prefix?: string;
  readonly state?: PillState;
}) {
  return (
    <>
      {state === "busy" ? (
        <DotSpinner variant="working" label="Updating location" className="size-[0.8125rem]" />
      ) : (
        <Icon
          icon={state === "missing" ? DangerIcon : icon}
          className={cn(state === "missing" && "text-warning")}
        />
      )}
      <span
        title={prefix === undefined ? label : `${prefix} ${label}`}
        className="min-w-0 truncate leading-[1.125rem]"
      >
        {prefix !== undefined && `${prefix} `}
        <span className="font-mono text-meta">{label}</span>
      </span>
      {state === "dirty" && (
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
      )}
    </>
  );
}
