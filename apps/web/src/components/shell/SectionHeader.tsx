import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

interface SectionAddAction {
  readonly label: string;
  readonly onAdd: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}

interface SectionHeaderProps {
  readonly id: string;
  readonly title: string;
  readonly add?: SectionAddAction | undefined;
}

export function SectionHeader({ id, title, add }: SectionHeaderProps) {
  return (
    <div className="flex h-7 items-center gap-1 pr-1 pl-2">
      <h2 id={id} className="min-w-0 flex-1 truncate text-meta font-medium text-fg-faint">
        {title}
      </h2>
      {add !== undefined && (
        <Button
          ref={add.buttonRef}
          variant="ghost"
          size="icon-sm"
          tabIndex={0}
          aria-label={add.label}
          title={add.label}
          onClick={add.onAdd}
          className="text-fg-muted"
        >
          <Icon icon={PlusIcon} />
        </Button>
      )}
    </div>
  );
}
