import { X as XIcon } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import type { ReactNode } from "react";
import { useCloseCrewRail } from "./railFocus.ts";

export function RailCard({
  label,
  closeLabel,
  className,
  title,
  summary,
  children,
}: {
  readonly label: string;
  readonly closeLabel: string;
  readonly className?: string | undefined;
  readonly title: ReactNode;
  readonly summary?: ReactNode;
  readonly children: ReactNode;
}) {
  const close = useCloseCrewRail();
  return (
    <aside
      aria-label={label}
      data-crew-rail=""
      className={cn("flex min-h-0 w-[22rem] max-w-full shrink-0 flex-col bg-canvas", className)}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <h2 className="min-w-0 text-body font-semibold text-fg">{title}</h2>
        {summary}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={closeLabel}
          onClick={close}
          className="text-fg-muted hover:text-fg"
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
      {children}
    </aside>
  );
}
