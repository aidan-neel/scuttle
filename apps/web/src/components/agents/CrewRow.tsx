import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { AgentDelegation } from "@scuttle/contracts";
import { AnimatePresence, useIsPresent } from "motion/react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { use, useId, useState } from "react";
import { workerName } from "@/components/thread/crew/useCrew.ts";
import { FOLLOWED_ROW, markFollowedRow } from "@/components/thread/endRoom.ts";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isWorkerWorking } from "@/lib/agentStatus.ts";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed, memberNeedsYou } from "@/lib/livePresence.ts";
import { crossfade, settleSpring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { type CrewAsks, CrewRowWorkers } from "./CrewRowWorkers.tsx";
import { crewWho, receiptText, roundStartedAt, workerCount } from "./crewRounds.ts";
import { InlineShow, InlineSwap } from "./InlineMotion.tsx";

/**
 * The receipt and the live words differ in width, so the width eases at a long move's pace. The
 * words still fade at a crossfade's, so the narrowing box never clips one that is still lit.
 */
const PHASE_SWAP = { ...settleSpring(300), opacity: crossfade } as const;

function RoundClock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);

  return <span data-crew-clock="">{formatLiveElapsed(elapsedSince(since, now))}</span>;
}

/**
 * One quiet line for a round of workers. It opens into the roster beneath it, and when the last
 * worker settles the line turns into its receipt where it sits and an open roster closes.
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
  const threads = useWorkspaceSelector((s) => s.threads);
  const [openWhile, setOpenWhile] = useState<"live" | "done" | null>(null);
  const listId = useId();
  const present = useIsPresent();
  const startedAt = roundStartedAt(delegations);
  if (startedAt === undefined) return null;

  const statusById = new Map(threads.map((thread) => [thread.id, thread.status.kind]));
  const needsYou = new Set(crew.members.filter(memberNeedsYou).map((m) => m.delegationId));

  const whoIs = (round: ReadonlyArray<AgentDelegation>) =>
    crewWho(
      round.map((delegation) => {
        const bot = agents.find((agent) => agent.primaryThreadId === delegation.childThreadId);
        return { name: workerName(delegation, bot), isBot: bot !== undefined };
      }),
    );
  const active = delegations.filter((delegation) =>
    isWorkerWorking(
      delegation,
      statusById.get(delegation.childThreadId),
      needsYou.has(delegation.id),
    ),
  );
  const live = active.length > 0;
  const phase = live ? "live" : "done";
  const open = openWhile === phase;
  const busy = whoIs(active);
  const waiting = delegations.filter(
    (d) => d.status === "waiting_parent" || d.status === "queued" || needsYou.has(d.id),
  );
  const waitingLabel = waiting.every((d) => needsYou.has(d.id))
    ? waiting.length === 1
      ? "needs you"
      : "need you"
    : "waiting";

  return (
    <div
      ref={live ? markFollowedRow : undefined}
      data-crew-row={!present ? "leaving" : phase}
      {...{ [FOLLOWED_ROW]: live ? "" : undefined }}
      className={cn("flex flex-col", lead ? "items-center pt-3" : "items-start pt-1.5")}
    >
      <div data-crew-header="" className="flex max-w-full">
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpenWhile(open ? null : phase)}
          className="flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-chip px-2 text-label whitespace-pre text-fg-muted tabular-nums outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus"
        >
          <span className="flex min-w-0 items-center overflow-hidden">
            <InlineShow when={live} transition={PHASE_SWAP}>
              <span className="inline-flex items-center">
                <InlineSwap text={busy}>{busy}</InlineSwap>
                {" on it"}
                <InlineShow when={!leadWorking}>
                  {" for "}
                  <RoundClock since={startedAt} />
                </InlineShow>
              </span>
            </InlineShow>
            <InlineShow when={!live} transition={PHASE_SWAP}>
              <span data-crew-receipt="">
                {waiting.length > 0
                  ? `${workerCount(waiting.length)} ${waitingLabel}`
                  : receiptText(delegations, whoIs(delegations))}
              </span>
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
            <CrewRowWorkers id={listId} delegations={delegations} crew={crew} />
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
