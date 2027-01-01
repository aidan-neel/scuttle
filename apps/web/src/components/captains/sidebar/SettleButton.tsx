import { Check } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

/** Row classes that make room for the button while it shows. */
export const SETTLE_ROW = {
  row: "group-hover/row:pr-7 group-has-focus-visible/row:pr-7 pointer-coarse:pr-8",
  trailing: "pointer-fine:group-hover/row:hidden pointer-fine:group-has-focus-visible/row:hidden",
} as const;

export function SettleButton({
  title,
  onSettle,
}: {
  readonly title: string;
  readonly onSettle: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={`Settle ${title}`}
      tooltip="Settle"
      onClick={onSettle}
      className="absolute top-1/2 right-0.5 -translate-y-1/2 text-fg-muted opacity-0 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100 pointer-coarse:opacity-100"
    >
      <Icon icon={Check} />
    </Button>
  );
}
