import {
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentDelegation } from "@scuttle/contracts";
import { AnimatePresence, useIsPresent } from "motion/react";
import { type ReactNode, useId, useState } from "react";
import { BOT_LEAD_INDENT } from "@/components/thread/botGutter.ts";
import { FaceRow } from "@/components/thread/crew/FaceRow.tsx";
import { delegationFace, workerName } from "@/components/thread/crew/useCrew.ts";
import { LeadMark } from "@/components/thread/LeadMark.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RollingText } from "@/components/ui/RollingText.tsx";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CrewRowWorkers, FACE_ON_TEXT } from "./CrewRowWorkers.tsx";
import { InlineShow, InlineSwap } from "./InlineMotion.tsx";
import {
  crewVerb,
  nameSeparator,
  namedWorkers,
  receiptText,
  roundSince,
  roundSpan,
  workerCount,
} from "./crewRounds.ts";

const ROW_TEXT = "text-[0.8125rem] leading-[1.125rem] font-normal";

interface Named {
  readonly delegation: AgentDelegation;
  readonly bot: Agent | undefined;
}

function NamedFaces({ workers }: { readonly workers: ReadonlyArray<Named> }) {
  return workers.map(({ delegation, bot }, index) => {
    const face = delegationFace(delegation, bot);
    return (
      <span key={delegation.id} className="contents">
        {nameSeparator(index, workers.length)}
        <span data-crew-name="" className="inline-flex shrink-0 items-center gap-1">
          <BotIdenticon
            avatar={face.avatar}
            seed={face.avatarSeed}
            size="row"
            still
            className={FACE_ON_TEXT}
          />
          <span className="text-fg-secondary">{workerName(delegation, bot)}</span>
        </span>
      </span>
    );
  });
}

function Clock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);
  return (
    <span data-crew-clock="">
      <RollingText text={formatLiveElapsed(elapsedSince(since, now))} live />
    </span>
  );
}

const SEPARATOR = <span aria-hidden>{" · "}</span>;

/**
 * Only the row carrying the Lead's face shows the clock, so the transcript never runs two. Its words
 * crossfade in place as workers join, leave or open into the roster. With the Crew Rail open the
 * rail owns the roster, so the row only counts and does not open.
 */
export function CrewRow({
  delegations,
  needsYou,
  lead,
  railOpen,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly needsYou: ReadonlySet<string>;
  readonly lead: ReactNode;
  readonly railOpen: boolean;
}) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const present = useIsPresent();
  if (delegations.length === 0) return null;

  const botFor = (delegation: AgentDelegation) =>
    agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
  const active = delegations.filter(isDelegationActive);
  const live = active.length > 0;
  const marked = lead !== null && lead !== undefined;
  const since = roundSince(delegations);
  const named = namedWorkers(active.map((delegation) => ({ delegation, bot: botFor(delegation) })));
  const expanded = open && !railOpen;
  const span = roundSpan(delegations);

  const counted = named === null || expanded || railOpen;
  const whoText = counted
    ? workerCount(active.length)
    : named.map(({ delegation, bot }) => workerName(delegation, bot)).join(",");
  const verb = `${crewVerb(active)} `;
  const headline = !live ? null : (
    <>
      <InlineShow when={marked}>
        <InlineSwap text={verb}>{verb}</InlineSwap>
      </InlineShow>
      <InlineSwap text={whoText}>
        {counted ? (
          workerCount(active.length)
        ) : (
          <span className="inline-flex items-center">
            <NamedFaces workers={named} />
          </span>
        )}
      </InlineSwap>
      <InlineShow when={!marked}>{" working"}</InlineShow>
      <InlineShow when={marked && since !== undefined}>
        {SEPARATOR}
        {since !== undefined && <Clock since={since} />}
      </InlineShow>
    </>
  );
  const receipt = live ? null : (
    <>
      <FaceRow
        className={FACE_ON_TEXT}
        faces={delegations.map((delegation) => ({
          id: delegation.id,
          ...delegationFace(delegation, botFor(delegation)),
        }))}
      />
      <span data-crew-receipt="" className="ml-[3px]">
        {receiptText(
          delegations,
          delegations.map((delegation) => workerName(delegation, botFor(delegation))),
        )}
        <InlineShow when={span !== null}>
          {SEPARATOR}
          <span className="tabular-nums">{span}</span>
        </InlineShow>
      </span>
    </>
  );

  return (
    <div
      data-crew-row={!present ? "leaving" : live ? "live" : "done"}
      className="flex flex-col items-start pt-3"
    >
      <div className={cn("relative flex h-7 max-w-full items-center", marked && BOT_LEAD_INDENT)}>
        {marked && present && <LeadMark face={lead} />}
        <button
          type="button"
          tabIndex={railOpen ? -1 : 0}
          disabled={railOpen}
          aria-expanded={railOpen ? undefined : open}
          aria-controls={railOpen ? undefined : listId}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            ROW_TEXT,
            "flex min-w-0 items-center gap-1 rounded-chip whitespace-pre outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus enabled:cursor-pointer",
            live
              ? "text-fg-muted enabled:hover:text-fg-secondary"
              : "text-fg-faint enabled:hover:text-fg-muted",
          )}
        >
          <span className="flex min-w-0 items-center overflow-hidden">{headline ?? receipt}</span>
          {!railOpen && (
            <Icon
              icon={live ? ChevronDownIcon : ChevronRightIcon}
              className={cn(
                "size-3 shrink-0 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                open && (live ? "rotate-180" : "rotate-90"),
              )}
            />
          )}
        </button>
      </div>
      <AnimatePresence initial={false}>
        {expanded && (
          <HeightReveal key="workers" className="w-full overflow-hidden">
            <CrewRowWorkers
              id={listId}
              delegations={delegations}
              botFor={botFor}
              needsYou={needsYou}
            />
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
