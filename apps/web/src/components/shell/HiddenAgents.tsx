import { ChevronRight as ChevronRightIcon, EyeOff as EyeOffIcon } from "@mynaui/icons-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useState } from "react";
import { ROW_LIST } from "@/components/captains/primitives/index.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { heightReveal } from "@/lib/motion";
import { cn } from "@/lib/utils.ts";
import { NavRowLabel } from "./NavRowLabel.tsx";

interface HiddenAgentsProps {
  readonly count: number;
  readonly needsYou: boolean;
  readonly children: ReactNode;
}

export function HiddenAgents({ count, needsYou, children }: HiddenAgentsProps) {
  const [expanded, setExpanded] = useState(false);
  if (count === 0) return null;

  return (
    <div>
      <button
        type="button"
        data-hidden-agents=""
        aria-expanded={expanded}
        tabIndex={0}
        onClick={() => setExpanded((value) => !value)}
        className="flex h-[1.875rem] w-full items-center gap-2 rounded-row pr-2.5 pl-2 text-left text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
      >
        <NavRowLabel icon={EyeOffIcon} label="Hidden" />
        {needsYou && !expanded && (
          <span
            role="img"
            aria-label="A hidden agent needs you"
            title="A hidden agent needs you"
            className="size-1.5 rotate-45 rounded-[1px] bg-attention"
          />
        )}
        <span className="text-meta text-fg-muted tabular-nums">{count}</span>
        <Icon
          icon={ChevronRightIcon}
          className={`size-[0.8125rem] text-fg-faint transition-transform duration-150 ease-out ${expanded ? "rotate-90" : ""}`}
        />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div key="hidden-agents" {...heightReveal} className="overflow-hidden">
            <ul className={cn(ROW_LIST, "pt-0.5")}>{children}</ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
