import { ChevronRight as OpenIcon, GitBranch as BranchIcon } from "@mynaui/icons-react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { use } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RING_LABEL, RING_TONE, type RingStatus, StatusRing } from "@/components/ui/StatusRing.tsx";
import { cn } from "@/lib/utils.ts";
import type { WorkCard, WorkCrewMember } from "./workBoardModel.ts";
import { decisionBadge } from "./workDecisions.ts";
import { type WorkProof, WorkSourcesContext, type WorktreeSlot } from "./workSources.ts";

const MAX_RINGS = 6;

const PROOF_RING: Record<WorkProof["outcome"], RingStatus> = {
  passed: "ready",
  failed: "failed",
  running: "working",
};

const portsLabel = ({ ports }: WorktreeSlot) =>
  ports.length === 1 ? `Port ${ports[0]}` : `Ports ${ports.join(", ")}`;

function CrewRings({ crew }: { readonly crew: ReadonlyArray<WorkCrewMember> }) {
  const label = crew.map(({ title, ring }) => `${title}: ${RING_LABEL[ring]}`).join(", ");

  return (
    <span role="img" aria-label={`Crew. ${label}`} className="ml-auto flex items-center gap-1">
      {crew.slice(0, MAX_RINGS).map(({ threadId, title, ring }) => (
        <span key={threadId} title={`${title}: ${RING_LABEL[ring]}`} className="flex">
          <StatusRing status={ring} label="" />
        </span>
      ))}
      {crew.length > MAX_RINGS && (
        <span className="text-meta text-fg-muted tabular-nums">+{crew.length - MAX_RINGS}</span>
      )}
    </span>
  );
}

/** What the card is waiting for, and that a click settles it. */
function DecisionLine({ decisions }: Pick<WorkCard, "decisions">) {
  const [first] = decisions;
  if (first === undefined) return null;
  const { label, ring } = decisionBadge(first);

  return (
    <span
      data-work-decision={first.item.kind}
      className={cn("flex min-w-0 items-center gap-1.5 text-meta", RING_TONE[ring])}
    >
      <StatusRing status={ring} label="" />
      <span className="truncate font-medium">{label}</span>
      {decisions.length > 1 && <span className="tabular-nums">+{decisions.length - 1}</span>}
      <Icon
        icon={OpenIcon}
        className="ml-auto size-3.5 shrink-0 text-fg-faint transition-[color,translate] duration-(--dur-hover) ease-hover group-hover/card:translate-x-0.5 group-hover/card:text-fg-secondary"
      />
    </span>
  );
}

export function WorkCardView({
  card,
  showProject,
  onOpen,
}: {
  readonly card: WorkCard;
  readonly showProject: boolean;
  readonly onOpen: (card: WorkCard) => void;
}) {
  const { slotOf, proofOf } = use(WorkSourcesContext);
  const { thread, owner } = card;
  const slot = thread === null ? null : slotOf(thread.id);
  const proof = thread === null ? null : proofOf(thread.id);
  const deciding = card.decisions.length > 0;
  const branch =
    !deciding && thread !== null && thread.runtime === "worktree" ? thread.branch : null;
  const reason = deciding ? null : card.reason;
  const failed = reason === "Failed" || reason === "Crew failed";

  return (
    <button
      type="button"
      tabIndex={0}
      data-work-card={card.id}
      onClick={() => onOpen(card)}
      className="group/card flex w-full shrink-0 cursor-pointer flex-col gap-2 rounded-[0.75rem] bg-panel p-3 text-left outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-raised focus-visible:shadow-focus"
    >
      <span className="flex items-start gap-2">
        <span className="line-clamp-2 min-w-0 flex-1 text-body leading-[1.35] font-medium text-fg">
          {card.title}
        </span>
        {owner !== null && (
          <span title={owner.name} className="shrink-0">
            <BotIdenticon avatar={botAvatarFor(owner)} size="row" />
          </span>
        )}
      </span>
      {branch !== null && (
        <span className="flex min-w-0 items-center gap-1.5 text-meta text-fg-muted">
          <Icon icon={BranchIcon} className="size-3.5 shrink-0" />
          <span className="truncate">{branch}</span>
          {slot !== null && (
            <span
              data-worktree-slot=""
              title={slot.ports.length > 0 ? portsLabel(slot) : undefined}
              className="ml-auto shrink-0 tabular-nums"
            >
              Slot {slot.slot}
            </span>
          )}
        </span>
      )}
      {proof !== null && (
        <span className="flex min-w-0 items-center gap-1.5 text-meta text-fg-secondary">
          <StatusRing status={PROOF_RING[proof.outcome]} />
          <span className="truncate">{proof.label}</span>
        </span>
      )}
      {(showProject || reason !== null || card.crew.length > 0) && (
        <span className="flex min-w-0 items-center gap-2 text-meta text-fg-muted">
          {showProject && <span className="min-w-0 flex-1 truncate">{card.projectName}</span>}
          {reason !== null && (
            <span className={cn("shrink-0", failed ? "text-danger" : "text-attention")}>
              {reason}
            </span>
          )}
          {card.crew.length > 0 && <CrewRings crew={card.crew} />}
        </span>
      )}
      <DecisionLine decisions={card.decisions} />
    </button>
  );
}
