import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import { useId, useState } from "react";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import privacyPolicy from "../../../../../PRIVACY.md?raw";

export function CloudPrivacyPolicy() {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className="px-4 py-3">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="-ml-[0.4375rem]"
      >
        Privacy policy
        <Icon icon={ChevronDownIcon} className={cn(open && "rotate-180")} />
      </Button>
      {open && (
        <div
          id={panelId}
          className="mt-2 max-h-[28rem] overflow-y-auto rounded-control bg-fg/[0.03] px-4 py-3 shadow-[inset_0_0_0_1px_var(--color-edge)]"
        >
          <MarkdownView content={privacyPolicy} softWrapped />
        </div>
      )}
    </div>
  );
}
