import { PanelLeftSolid as PanelLeftSolidIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

export function NarrowSidebarButton({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={open ? "Close sidebar" : "Open sidebar"}
      aria-expanded={open}
      tooltipSide="bottom"
      onClick={onToggle}
      className="desktop-no-drag"
    >
      <Icon icon={PanelLeftSolidIcon} />
    </Button>
  );
}
