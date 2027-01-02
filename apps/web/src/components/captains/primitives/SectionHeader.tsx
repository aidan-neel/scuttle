import { Plus } from "@mynaui/icons-react";
import type { Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export interface SectionHeaderAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement> | undefined;
}

export function SectionHeader({
  title,
  id,
  action,
  className,
}: {
  readonly title: string;
  readonly id?: string;
  readonly action?: SectionHeaderAction;
  readonly className?: string;
}) {
  return (
    <div
      className={cn(
        "mt-2.5 flex h-[1.625rem] items-center justify-between pr-1.5 pl-2 first:mt-0",
        className,
      )}
    >
      <h2 id={id} className="truncate text-label font-medium text-fg-secondary">
        {title}
      </h2>
      {action !== undefined && (
        <Button
          ref={action.buttonRef}
          variant="ghost"
          size="icon-sm"
          aria-label={action.label}
          tooltip={action.label}
          onClick={action.onClick}
          className="size-6 text-fg-muted"
        >
          <Icon icon={Plus} className="size-4" />
        </Button>
      )}
    </div>
  );
}
