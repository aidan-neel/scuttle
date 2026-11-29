import { ArrowUp, ChevronDown, GitBranch, Monitor, Plus } from "@mynaui/icons-react";
import { BrandLogo } from "@web/components/ui/BrandLogo.tsx";
import { Icon } from "@web/components/ui/Icon.tsx";
import type { ReactNode } from "react";

import { GhostIcon, ProjectIdenticon } from "@/components/demo/parts";
import { BRANCH, MODEL, PROJECT } from "@/lib/demo/content";

const PLACEHOLDER = "Ask anything, / for commands, @ for context";

const SEND_FILL = {
  primary:
    "text-on-primary shadow-(--shadow-primary) [background:linear-gradient(180deg,var(--fill-primary-top),var(--fill-primary-bottom))]",
  secondary:
    "text-fg opacity-50 shadow-(--shadow-raised) [background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))]",
} as const;

interface ComposerProps {
  readonly draft: string;
  readonly compact?: boolean;
  readonly targets?: boolean;
}

export const Composer = ({ draft, compact = false, targets = false }: ComposerProps) => {
  const hasDraft = draft.length > 0;
  return (
    <div
      className={`relative rounded-composer transition-[background-color,box-shadow] duration-150 ease-out ${
        hasDraft ? "bg-raised shadow-composer-focus" : "bg-panel shadow-composer"
      }`}
    >
      <div
        data-target={targets ? "composer-input" : undefined}
        data-cursor={targets ? "ibeam" : undefined}
        className={`relative block w-full px-4 text-prompt break-words whitespace-pre-wrap text-fg ${
          compact ? "min-h-12 pt-3.5 pb-1" : "min-h-15 pt-4 pb-1.5"
        }`}
      >
        {hasDraft ? (
          <span>
            {draft}
            <span className="demo-caret" aria-hidden="true" />
          </span>
        ) : (
          <span className="block truncate text-fg-muted">{PLACEHOLDER}</span>
        )}
      </div>
      <div className={`flex items-center gap-1 px-2.5 pt-1 ${compact ? "pb-2.5" : "pb-3"}`}>
        <GhostIcon icon={Plus} />
        <span className="flex-1" />
        <span
          data-target={targets ? "send" : undefined}
          data-cursor={targets ? "hand" : undefined}
          className={`demo-press grid size-7 place-items-center rounded-control transition-[opacity,box-shadow] duration-150 ${
            SEND_FILL[hasDraft ? "primary" : "secondary"]
          }`}
        >
          <Icon icon={ArrowUp} className="size-[1.0625rem]" />
        </span>
      </div>
    </div>
  );
};

const Pill = ({ children }: { readonly children: ReactNode }) => (
  <span className="inline-flex h-6 shrink-0 items-center gap-1 px-1.5 text-label text-fg-muted">
    {children}
  </span>
);

export const ComposerContextBar = () => (
  <div className="flex min-h-7 items-center gap-x-0.5 px-1 pt-1.5">
    <Pill>
      <ProjectIdenticon name={PROJECT} size="sm" className="size-3" />
      <span className="text-fg-secondary">{PROJECT}</span>
      <Icon icon={ChevronDown} className="size-3 text-fg-faint" />
    </Pill>
    <Pill>
      <Icon icon={Monitor} className="size-[0.8125rem]" />
      Local
      <Icon icon={ChevronDown} className="size-3 text-fg-faint" />
    </Pill>
    <Pill>
      <Icon icon={GitBranch} className="size-[0.8125rem]" />
      <span className="truncate">{BRANCH}</span>
      <Icon icon={ChevronDown} className="size-3 text-fg-faint" />
    </Pill>
    <span className="min-w-2 flex-1" />
    <Pill>
      <BrandLogo brand="claude" className="size-[0.8125rem]" />
      <span className="font-medium text-fg">{MODEL.name}</span>
      <span>{MODEL.effort}</span>
      <Icon icon={ChevronDown} className="size-3 text-fg-faint" />
    </Pill>
  </div>
);
