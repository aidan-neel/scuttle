import { PanelRight as PanelRightIcon } from "@mynaui/icons-react";
import type { Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { setCrewRailOpen, useCrewRailOpen } from "@/lib/crewRail.ts";
import { cn } from "@/lib/utils.ts";
import { useRememberRailOpener } from "./railFocus.ts";

export function RailToggle({
  className,
  ref,
}: {
  readonly className?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  const open = useCrewRailOpen();
  const remember = useRememberRailOpener();
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={open ? "Hide live crew rail" : "Show live crew rail"}
      aria-pressed={open}
      title={open ? "Hide live crew rail" : "Show live crew rail"}
      onClick={(event) => {
        remember(event.currentTarget);
        setCrewRailOpen(!open);
      }}
      className={cn("shrink-0 text-fg-muted hover:text-fg aria-pressed:text-fg", className)}
    >
      <Icon icon={PanelRightIcon} />
    </Button>
  );
}
