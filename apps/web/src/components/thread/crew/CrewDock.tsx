import { use } from "react";
import { PrRailContext } from "../prRail.ts";
import { ChevronDown as ChevronDownIcon, PanelRight as PanelRightIcon } from "@mynaui/icons-react";
import type { Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { setCrewRailOpen, useCrewRailOpen } from "@/lib/crewRail.ts";
import { countCrew, crewSummary } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils.ts";
import { FaceRow } from "./FaceRow.tsx";
import { useRememberRailOpener } from "./railFocus.ts";
import type { CrewMember } from "./useCrew.ts";

export function CrewToggle({
  members,
  expanded,
  onToggle,
}: {
  readonly members: ReadonlyArray<CrewMember>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const summary = crewSummary(countCrew(members));
  return (
    <button
      type="button"
      tabIndex={0}
      aria-expanded={expanded}
      aria-label={`${summary}. ${expanded ? "Collapse" : "Expand"} crew`}
      onClick={onToggle}
      className="flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-chip px-1.5 text-label text-fg-muted outline-none hover:bg-(--wash) hover:text-fg-secondary focus-visible:shadow-focus"
    >
      <FaceRow faces={members.map((member) => ({ ...member, id: member.delegationId }))} />
      <span className="@max-sm/dock:sr-only">{summary}</span>
      <Icon
        icon={ChevronDownIcon}
        className={cn(
          "size-[0.9375rem] transition-transform duration-(--dur-hover) motion-reduce:transition-none",
          !expanded && "-rotate-90",
        )}
      />
    </button>
  );
}

export function RailToggle({
  className,
  ref,
}: {
  readonly className?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}) {
  const rail = use(PrRailContext);
  const open = useCrewRailOpen() && !rail?.pr;
  const remember = useRememberRailOpener();
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="icon"
      aria-label={open ? "Hide live crew rail" : "Show live crew rail"}
      aria-pressed={open}
      title={open ? "Hide live crew rail" : "Show live crew rail"}
      onClick={(event) => {
        rail?.select(null);
        remember(event.currentTarget);
        setCrewRailOpen(!open);
      }}
      className={cn("shrink-0 text-fg-muted hover:text-fg aria-pressed:text-fg", className)}
    >
      <Icon icon={PanelRightIcon} />
    </Button>
  );
}
