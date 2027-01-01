import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { AgentDelegation } from "@scuttle/contracts";
import { AnimatePresence, useIsPresent } from "motion/react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { use, useId, useState } from "react";
import { workerName } from "@/components/thread/crew/useCrew.ts";
import { FOLLOWED_ROW, markFollowedRow } from "@/components/thread/endRoom.ts";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed, memberNeedsYou } from "@/lib/livePresence.ts";
import { crossfade, settleSpring } from "@/lib/motion.ts";
import { HoldEndContext, holdNoRoom } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type CrewAsks, CrewRowWorkers } from "./CrewRowWorkers.tsx";
import { crewStartedAt, crewWho, workerCount } from "./crewWords.ts";
import { InlineShow, InlineSwap } from "./InlineMotion.tsx";

/**
 * The live and the waiting words differ in width, so the width eases at a long move's pace. The
 * words still fade at a crossfade's, so the narrowing box never clips one that is still lit.
 */
const PHASE_SWAP = { ...settleSpring(300), opacity: crossfade } as const;

function CrewClock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);

  return <span data-crew-clock="">{formatLiveElapsed(elapsedSince(since, now))}</span>;
}

/**
 * One quiet line for the active workers, which opens into the roster beneath it. Everything it
 * says comes from its props, so the words hold still while the row leaves with its last worker.
 */
export function CrewRow({
  delegations,
  crew,
  leadWorking,
}: {
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly crew: CrewAsks;
  /** The lead's own work row has the clock while it runs, so the transcript never shows two. */
  readonly leadWorking: boolean;
}) {
  const lead = use(LeadIdentityContext);
  const agents = useWorkspaceSelector((s) => s.agents);
  const [open, setOpen] = useState(false);
  const listId = useId();
  const present = useIsPresent();
  const startedAt = crewStartedAt(delegations);
  if (startedAt === undefined) return null;

  const needsYou = new Set(crew.members.filter(memberNeedsYou).map((m) => m.delegationId));

  const whoIs = (workers: ReadonlyArray<AgentDelegation>) =>
    crewWho(
      workers.map((delegation) => {
        const bot = agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
        return { name: workerName(delegation, bot), isBot: bot !== undefined };
      }),
    );
  const waiting = delegations.filter(
    (d) => d.status === "waiting_parent" || d.status === "queued" || needsYou.has(d.id),
  );
  const working = delegations.filter((delegation) => !waiting.includes(delegation));
  const live = working.length > 0;
  const phase = live ? "live" : "waiting";
  const busy = whoIs(working);
  const waitingLabel = waiting.every((d) => needsYou.has(d.id))
    ? waiting.length === 1
      ? "needs you"
      : "need you"
    : "waiting";

  return (
    <div
      ref={markFollowedRow}
      data-crew-row={present ? phase : "leaving"}
      {...{ [FOLLOWED_ROW]: "" }}
      className={cn("flex flex-col items-start pt-2", lead && "ml-9")}
    >
      <div data-crew-header="" className="flex max-w-full">
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="-ml-2 flex h-7 max-w-[calc(100%+0.5rem)] min-w-0 cursor-pointer items-center gap-1 rounded-chip px-2 text-label whitespace-pre text-fg-muted tabular-nums outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
        >
          <span className="flex min-w-0 items-center overflow-hidden">
            <InlineShow when={live} transition={PHASE_SWAP}>
              <span className="inline-flex items-center">
                <InlineSwap text={busy}>{busy}</InlineSwap>
                {" on it"}
                <InlineShow when={!leadWorking}>
                  {" for "}
                  <CrewClock since={startedAt} />
                </InlineShow>
              </span>
            </InlineShow>
            <InlineShow when={!live} transition={PHASE_SWAP}>
              <span data-crew-waiting="">{`${workerCount(waiting.length)} ${waitingLabel}`}</span>
            </InlineShow>
          </span>
          <Icon
            icon={ChevronRightIcon}
            className={cn(
              "size-3 shrink-0 transition-transform duration-(--dur-hover) motion-reduce:transition-none",
              open ? "rotate-90" : "rotate-0",
            )}
          />
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <HeightReveal key="workers" className="w-[27.5rem] max-w-full">
            <HoldEndContext value={holdNoRoom}>
              <CrewRowWorkers id={listId} delegations={delegations} crew={crew} />
            </HoldEndContext>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
