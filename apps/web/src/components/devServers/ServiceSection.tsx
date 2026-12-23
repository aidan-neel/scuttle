import { Plus as PlusIcon } from "@mynaui/icons-react";
import { AnimatePresence } from "motion/react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";

interface ServiceSectionProps {
  readonly title: string;
  /** The verb on the button and the full name it goes by, such as "Start" and "Start dev server". */
  readonly action: { readonly verb: string; readonly label: string };
  readonly emptyText: string;
  readonly empty: boolean;
  readonly renderForm: (close: () => void) => ReactNode;
  readonly children: ReactNode;
}

/** A titled list whose header button opens a form in place, above the rows it adds to. */
export function ServiceSection({
  title,
  action,
  emptyText,
  empty,
  renderForm,
  children,
}: ServiceSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  const returnFocus = (form: HTMLElement) => {
    if (form.contains(document.activeElement)) toggle.current?.focus();
  };

  return (
    <section aria-label={title}>
      <header className="flex h-7 items-center justify-between pr-0.5 pl-2">
        <h3 className="text-label font-medium text-fg">{title}</h3>
        <Button
          ref={toggle}
          type="button"
          tabIndex={0}
          variant="ghost"
          size="sm"
          aria-label={action.label}
          aria-expanded={formOpen}
          onClick={() => setFormOpen((open) => !open)}
          className={cn(formOpen && "bg-(--wash) text-fg")}
        >
          <Icon icon={PlusIcon} />
          {action.verb}
        </Button>
      </header>
      <AnimatePresence initial={false}>
        {formOpen && (
          <HeightReveal key="form" onLeave={returnFocus}>
            {renderForm(() => setFormOpen(false))}
          </HeightReveal>
        )}
        {empty && !formOpen && (
          <HeightReveal key="empty">
            <p className="px-2 pt-0.5 pb-2 text-label text-fg-muted">{emptyText}</p>
          </HeightReveal>
        )}
      </AnimatePresence>
      <ul>
        <AnimatePresence initial={false}>{children}</AnimatePresence>
      </ul>
    </section>
  );
}
