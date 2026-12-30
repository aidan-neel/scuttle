import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";

export function NavRowLabel({
  icon,
  label,
  active = false,
}: {
  readonly icon: UiIcon;
  readonly label: string;
  readonly active?: boolean;
}) {
  return (
    <>
      <span className="grid size-5 shrink-0 place-items-center">
        <Icon icon={icon} className={cn("size-4", active ? "text-fg" : "text-fg-muted")} />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </>
  );
}
