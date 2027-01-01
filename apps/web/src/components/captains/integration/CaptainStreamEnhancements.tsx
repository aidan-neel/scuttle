import { describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { CaptainSwarm, Thread } from "@scuttle/contracts";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import { type RefObject, useState } from "react";
import type { ComposerHandle } from "@/components/home/Composer.tsx";
import { formatModelSlug } from "@/lib/modelName.ts";
import { isAgentStarted } from "@/lib/sidebarThreads.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useQuietRuns } from "../api.ts";
import { crewOf } from "../sidebar/sidebarModel.ts";
import { type SelectionAction, SelectionPopover } from "../steering/index.ts";
import { crewLook, InlineAskPills, LiveStatusTail, QuietRunsDivider } from "../stream/index.ts";
import { SwarmProposalCard, type SwarmWorkerPlan } from "../swarms/index.ts";
import { useCaptainGoals, useCaptainSwarms, useWorkMutation } from "../workApi.ts";
import { useCaptainWorkbench } from "./captainWorkbench.tsx";
import { useSelectedPassage } from "./useSelectedPassage.ts";
import { useThreadBranches } from "./useThreadBranches.ts";

const ACTIVE_SWARM = new Set<CaptainSwarm["status"]>(["proposed", "running", "paused"]);

const quoteOf = (text: string) =>
  `${text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}\n\n`;

const workersOf = (swarm: CaptainSwarm): ReadonlyArray<SwarmWorkerPlan> =>
  Array.from({ length: swarm.plannedWorkers }, (_, place) => {
    const model = swarm.models[place % swarm.models.length];
    return model === undefined
      ? []
      : [
          {
            id: `${swarm.id}-${place}`,
            look: crewLook(place),
            task: `Worker ${place + 1}`,
            providerKind: model.providerKind,
            modelLabel: formatModelSlug(model.model),
            slot: place + 1,
          },
        ];
  }).flat();

/** The questions one turn asked, under that turn. */
export function TurnAskPills({ turnId }: { readonly turnId: string }) {
  const workbench = useCaptainWorkbench();
  const asks = workbench?.asks.filter((ask) => ask.sourceTurnId === turnId) ?? [];
  if (workbench === null || asks.length === 0) return null;
  return <InlineAskPills asks={asks} onOpen={workbench.setOpenAskId} className="mb-5" />;
}

function Swarms({
  thread,
  swarms,
  crew,
}: {
  readonly thread: Thread;
  readonly swarms: ReadonlyArray<CaptainSwarm>;
  readonly crew: ReadonlyArray<Thread>;
}) {
  const goals = useCaptainGoals(thread.id);
  const mutate = useWorkMutation(thread.id);

  return swarms.map((swarm) => {
    const goal =
      goals.kind === "ready" ? goals.value.find(({ id }) => id === swarm.goalId) : undefined;
    const working = crew.filter(
      ({ id, status }) => swarm.crewThreadIds.includes(id) && status.kind === "running",
    ).length;
    return (
      <SwarmProposalCard
        key={swarm.id}
        swarm={swarm}
        goalKey={goal?.key ?? null}
        workers={workersOf(swarm)}
        progress={{ working, spentUsd: null }}
        onApprove={(limits) =>
          mutate((api) => api.resolveSwarmProposal(swarm.id, "approve", limits))
        }
        onDismiss={() => mutate((api) => api.resolveSwarmProposal(swarm.id, "cancel"))}
      />
    );
  });
}

function PassageActions({
  thread,
  scrollRef,
  composerRef,
}: {
  readonly thread: Thread;
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly composerRef: RefObject<ComposerHandle | null>;
}) {
  const { passage, clear } = useSelectedPassage(scrollRef);
  const branches = useThreadBranches(thread);
  const [error, setError] = useState<string | null>(null);

  const act = async (action: SelectionAction, text: string) => {
    setError(null);
    clear();
    try {
      switch (action) {
        case "quote":
          document.getSelection()?.removeAllRanges();
          composerRef.current?.appendDraft({ text: quoteOf(text), images: [], embeds: [] });
          composerRef.current?.focus();
          return;
        case "copy":
          return await navigator.clipboard.writeText(text);
        case "side-chat":
          return void (await branches.openSideChat({ selectedText: text }));
        case "fork":
        case "fork-summary":
          return void (await branches.fork(action === "fork-summary", { selectedText: text }));
      }
    } catch (cause) {
      setError(describeApiError(cause, "That didn't work. Try again."));
    }
  };

  return (
    <>
      <SelectionPopover
        passage={passage}
        onAction={(action, text) => void act(action, text)}
        onDismiss={clear}
      />
      {error !== null && (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      )}
    </>
  );
}

const firstStart = (threads: ReadonlyArray<Thread>): string | undefined =>
  threads
    .flatMap(({ status }) => (status.kind === "running" ? [status.startedAt] : []))
    .toSorted()[0];

/** What a Captain adds under the turns: quiet runs, open questions, swarms and working Crew. */
export function CaptainStreamEnhancements({
  thread,
  turnIds,
  scrollRef,
  composerRef,
}: {
  readonly thread: Thread;
  /** Turns on show, which carry the questions they asked. */
  readonly turnIds: ReadonlyArray<string>;
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly composerRef: RefObject<ComposerHandle | null>;
}) {
  const workbench = useCaptainWorkbench();
  const isCaptain = thread.captain !== undefined;
  const quietRuns = resourceValue(useQuietRuns(isCaptain ? thread.id : null)) ?? [];
  const threads = useWorkspaceSelector((state) => state.threads);
  const crew = isCaptain ? crewOf(threads, thread.id) : [];
  // BotLiveTail already renders delegated workers.
  const standalone = crew.filter((thread) => !isAgentStarted(thread));
  const startedAt = firstStart(standalone);
  const working = standalone.filter(({ status }) => status.kind === "running").length;
  const load = useCaptainSwarms(isCaptain ? thread.id : null);
  const swarms =
    load.kind === "ready" ? load.value.filter(({ status }) => ACTIVE_SWARM.has(status)) : [];
  // A swarm's card already asks for its approval.
  const onCards = new Set<string | null>(swarms.map(({ proposalAskId }) => proposalAskId));
  const loose =
    workbench?.pendingAsks.filter(
      ({ id, sourceTurnId }) =>
        !onCards.has(id) && (sourceTurnId === null || !turnIds.includes(sourceTurnId)),
    ) ?? [];

  return (
    <>
      <div className="flex flex-col gap-4 empty:hidden [&:not(:empty)]:pt-4">
        {quietRuns.length > 0 && <QuietRunsDivider runs={quietRuns} />}
        {swarms.length > 0 && <Swarms thread={thread} swarms={swarms} crew={crew} />}
        {workbench !== null && loose.length > 0 && (
          <InlineAskPills asks={loose} onOpen={workbench.setOpenAskId} />
        )}
        {startedAt !== undefined && !isThreadBusy(thread.status) && (
          <LiveStatusTail step={`${working} Crew working`} startedAt={startedAt} />
        )}
      </div>
      <PassageActions thread={thread} scrollRef={scrollRef} composerRef={composerRef} />
    </>
  );
}
