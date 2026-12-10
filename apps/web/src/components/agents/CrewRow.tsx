import { ChevronRight as ChevronRightIcon, XCircle as XCircleIcon } from "@mynaui/icons-react";
import type { Agent, AgentDelegation } from "@scuttle/contracts";
import { AnimatePresence, useIsPresent } from "motion/react";
import { type MouseEvent, useId, useState } from "react";
import { FOLLOWED_ROW, markFollowedRow } from "@/components/thread/endRoom.ts";
import { workerName } from "@/components/thread/crew/useCrew.ts";
import { SubagentInlineLink } from "@/components/thread/SubagentInlineLink.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { RollingText } from "@/components/ui/RollingText.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { isDelegationActive } from "@/lib/agentStatus.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { crossfade, settleSpring } from "@/lib/motion.ts";
import { useHeldValue } from "@/lib/useHeldValue.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CrewRowWorkers } from "./CrewRowWorkers.tsx";
import { InlineShow, InlineSwap } from "./InlineMotion.tsx";
import {
  crewVerb,
  LEAD_WORK_HOLD_MS,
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

function NamedIds({ workers }: { readonly workers: ReadonlyArray<Named> }) {
  return workers.map(({ delegation, bot }, index) => (
    <span key={delegation.id} className="contents">
      {nameSeparator(index, workers.length)}
      <span data-crew-name="" className="shrink-0 font-medium text-input">
        <SubagentInlineLink
          threadId={delegation.childThreadId}
          label={workerName(delegation, bot)}
        />
      </span>
    </span>
  ));
}

function Clock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);
  return (
    <span data-crew-clock="">
      <RollingText text={formatLiveElapsed(elapsedSince(since, now))} live />
    </span>
  );
}

/**
 * The receipt can be far wider than the live words, so the width eases at a long move's pace. The
 * words still fade at a crossfade's, so the narrowing box never clips one that is still lit.
 */
const PHASE_SWAP = { ...settleSpring(300), opacity: crossfade } as const;

/**
 * Only the row the Lead waits on says "Waiting on" and shows the clock. Both leave together once the
 * Lead's own turn has held the live edge for `LEAD_WORK_HOLD_MS`, so a short wake-up turn never
 * blinks them out and back, and the transcript settles on the Lead's one clock. The Lead's face
 * never sits here: it stays on the Lead's own words. The header is centred and
 * its words crossfade in place as workers join, leave or open into the roster, which stays
 * left-aligned below it. With the Crew Rail open the rail owns the roster, so the row only counts
 * and does not open. When its last worker settles, the row turns into its receipt where it sits:
 * the words crossfade and an open roster closes, so the receipt reads the same wherever it lands.
 */
export function CrewRow({
  delegations,
  needsYou,
  current,
  railOpen,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly needsYou: ReadonlySet<string>;
  readonly current: boolean;
  readonly railOpen: boolean;
}) {
  const agents = useWorkspaceSelector((s) => s.agents);
  const [openWhile, setOpenWhile] = useState<"live" | "done" | null>(null);
  const listId = useId();
  const present = useIsPresent();
  const waitedOn = useHeldValue(current, String(current), current ? 0 : LEAD_WORK_HOLD_MS);
  if (delegations.length === 0) return null;

  const botFor = (delegation: AgentDelegation) =>
    agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
  const active = delegations.filter(isDelegationActive);
  const live = active.length > 0;
  const phase = live ? "live" : "done";
  const open = openWhile === phase;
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
      <InlineShow when={waitedOn}>
        <InlineSwap text={verb}>{verb}</InlineSwap>
      </InlineShow>
      <InlineSwap text={whoText}>
        {counted ? (
          workerCount(active.length)
        ) : (
          <span className="inline-flex items-center">
            <NamedIds workers={named} />
          </span>
        )}
      </InlineSwap>
      <InlineShow when={!waitedOn}>{" working"}</InlineShow>
      <InlineShow when={waitedOn && since !== undefined}>
        {" for "}
        {since !== undefined && <Clock since={since} />}
      </InlineShow>
    </>
  );
  const toggle = () => setOpenWhile(open ? null : phase);
  const toggleFromWords = (event: MouseEvent<HTMLElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !event.currentTarget.contains(target) || target.closest("a, button")) return;
    toggle();
  };
  const anyFailed = delegations.some((delegation) => delegation.status === "failed");
  const receipt = live ? null : (
    <>
      <span data-crew-receipt="" className="tabular-nums">
        {receiptText(
          delegations,
          delegations.map((delegation) => workerName(delegation, botFor(delegation))),
          span,
        )}
      </span>
      {anyFailed && <Icon icon={XCircleIcon} className="ml-1 size-3.5 shrink-0 text-danger" />}
    </>
  );

  return (
    <div
      ref={live ? markFollowedRow : undefined}
      data-crew-row={!present ? "leaving" : live ? "live" : "done"}
      {...{ [FOLLOWED_ROW]: live ? "" : undefined }}
      className="flex flex-col items-center pt-3"
    >
      <div className="flex h-7 max-w-full items-center">
        <div
          data-crew-header=""
          onClick={railOpen ? undefined : toggleFromWords}
          className={cn(
            ROW_TEXT,
            "flex min-w-0 items-center whitespace-pre transition-colors duration-(--dur-hover)",
            !railOpen && "cursor-pointer",
            live ? "text-fg-muted" : "text-fg-faint",
            !railOpen && (live ? "hover:text-fg-secondary" : "hover:text-fg-muted"),
          )}
        >
          <span className="flex min-w-0 items-center overflow-hidden">
            <InlineShow when={live} transition={PHASE_SWAP}>
              <Shimmer active={live && waitedOn}>{headline}</Shimmer>
            </InlineShow>
            <InlineShow when={!live} transition={PHASE_SWAP}>
              <span className="inline-flex items-center">{receipt}</span>
            </InlineShow>
          </span>
          <InlineShow when={!railOpen}>
            <button
              type="button"
              tabIndex={0}
              aria-expanded={open}
              aria-controls={listId}
              aria-label={open ? "Hide workers" : "Show workers"}
              onClick={toggle}
              className="flex cursor-pointer items-center rounded-chip pl-1 outline-none focus-visible:shadow-focus"
            >
              <Icon
                icon={ChevronRightIcon}
                className={cn(
                  "size-3 shrink-0 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                  open ? "rotate-90" : "rotate-0",
                )}
              />
            </button>
          </InlineShow>
        </div>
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
