import { ChevronDown as ChevronDownIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import { AnimatePresence, motion } from "motion/react";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { heightReveal } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { useSectionCollapsed } from "./sidebarSections.ts";

interface SectionAddAction {
  readonly label: string;
  readonly onAdd: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
}

interface SidebarSectionProps {
  readonly id: "projects" | "agents" | "threads";
  readonly title: string;
  readonly add?: SectionAddAction | undefined;
  /** Shown beside the title while the section is collapsed. */
  readonly collapsedDetail?: string | undefined;
  readonly sectionRef?: Ref<HTMLElement>;
  readonly children: ReactNode;
}

export function SidebarSection({
  id,
  title,
  add,
  collapsedDetail,
  sectionRef,
  children,
}: SidebarSectionProps) {
  const { collapsed, toggle } = useSectionCollapsed(id);
  const headingId = `${id}-heading`;

  return (
    <section ref={sectionRef} aria-labelledby={headingId}>
      <div className="flex h-7 items-center justify-between gap-1 pr-1.5">
        <h2 className="min-w-0">
          <button
            type="button"
            tabIndex={0}
            aria-expanded={!collapsed}
            onClick={toggle}
            className="flex h-6 max-w-full cursor-pointer items-center gap-1.5 rounded-chip pr-1.5 pl-2.5 text-meta font-medium text-fg-faint outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg-secondary focus-visible:shadow-focus"
          >
            <span id={headingId} className="shrink-0">
              {title}
            </span>
            {collapsed && collapsedDetail !== undefined && (
              <span className="min-w-0 truncate font-normal text-fg-secondary">
                {collapsedDetail}
              </span>
            )}
            <Icon
              icon={ChevronDownIcon}
              className={cn(
                "size-3 shrink-0 transition-transform duration-150 ease-out",
                collapsed && "-rotate-90",
              )}
            />
          </button>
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
      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div key={id} {...heightReveal} className="overflow-hidden">
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
