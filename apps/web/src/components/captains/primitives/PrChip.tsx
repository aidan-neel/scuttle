import { GitMerge, GitPullRequest } from "@mynaui/icons-react";
import type { MouseEventHandler } from "react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export type PrChipState = "open" | "merged" | "draft" | "closed";

const STATES: Record<
  PrChipState,
  { readonly icon: UiIcon; readonly tone: string; readonly label: string }
> = {
  open: { icon: GitPullRequest, tone: "text-success", label: "Open pull request" },
  merged: { icon: GitMerge, tone: "text-merged", label: "Merged pull request" },
  draft: { icon: GitPullRequest, tone: "text-fg-faint", label: "Draft pull request" },
  closed: { icon: GitPullRequest, tone: "text-danger", label: "Closed pull request" },
};

const CHIP =
  "inline-flex h-5 items-center gap-1 rounded-chip bg-(--wash-strong) pr-1.5 pl-[0.3125rem] align-[-2px] text-[0.8125rem]/5 font-semibold text-fg tabular-nums whitespace-nowrap";
const LINK =
  "no-underline outline-none transition-[background-color] duration-(--dur-hover) ease-hover hover:bg-selected focus-visible:shadow-focus";

type PrChipProps = {
  readonly number: number;
  readonly state: PrChipState;
  readonly className?: string;
} & (
  | { readonly href: string; readonly onClick?: MouseEventHandler<HTMLAnchorElement> }
  | { readonly href?: undefined; readonly onClick?: undefined }
);

export function PrChip({ number, state, className, href, onClick }: PrChipProps) {
  const { icon, tone, label } = STATES[state];
  const content = (
    <>
      <Icon
        icon={icon}
        label={label}
        strokeWidth={2}
        className={cn("size-[0.8125rem] shrink-0", tone)}
      />
      #{number}
    </>
  );

  if (href === undefined) return <span className={cn(CHIP, className)}>{content}</span>;

  return (
    <a href={href} onClick={onClick} tabIndex={0} className={cn(CHIP, LINK, className)}>
      {content}
    </a>
  );
}
