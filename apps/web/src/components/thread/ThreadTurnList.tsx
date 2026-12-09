import type {
  RespondApprovalInput,
  ThreadCheckpoint,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
import { AnimatePresence, useReducedMotion } from "motion/react";
import {
  createRef,
  memo,
  type ReactNode,
  type RefObject,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ScuttleVizCard } from "@/components/viz/index.ts";
import { formatTurnTimestamp, shouldShowTurnTimestamp } from "@/lib/format.ts";
import { isOptimisticTurnId, rewindTargetFor } from "@/lib/threadDetailReducer.ts";
import { FollowTravelContext, HoldEndContext, useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { ViewportRootContext } from "@/lib/useNearViewport.ts";
import { cn } from "@/lib/utils.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { CheckoutFileProvider } from "./CheckoutFileViewer.tsx";
import { SecretRequestCards, useSecretRequests } from "./SecretRequestCard.tsx";
import { hiddenPermissionRequests } from "./conversationTurns.ts";
import { PlaceKeeper } from "./PlaceKeeper.tsx";
import { ThreadTurnView } from "./ThreadTurnView.tsx";
import type { ScrollHold } from "./useStickToBottom.ts";
import { rendersEagerly } from "./turnWindow.ts";
import { useEarlierSentinel } from "./useEarlierSentinel.ts";
import { useTurnWindow } from "./useTurnWindow.ts";

const NO_VISUALIZATIONS: ReadonlyArray<ThreadVisualization> = [];
const NO_CHECKPOINTS: ReadonlyArray<ThreadCheckpoint> = [];
const EMPTY_VIZ_MAP: ReadonlyMap<string, ReadonlyArray<ThreadVisualization>> = new Map();
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

const groupVisualizationsByTurn = (
  visualizations: ReadonlyArray<ThreadVisualization>,
): ReadonlyMap<string, ReadonlyArray<ThreadVisualization>> => {
  if (visualizations.length === 0) return EMPTY_VIZ_MAP;
  const byTurn = new Map<string, Array<ThreadVisualization>>();
  for (const viz of visualizations) {
    if (viz.turnId === undefined) continue;
    const list = byTurn.get(viz.turnId) ?? [];
    list.push(viz);
    byTurn.set(viz.turnId, list);
  }
  return byTurn;
};

export const unlinkedVisualizations = (
  turns: ReadonlyArray<ThreadTurn>,
  visualizations: ReadonlyArray<ThreadVisualization>,
): ReadonlyArray<ThreadVisualization> => {
  if (visualizations.length === 0) return NO_VISUALIZATIONS;
  const turnIds = new Set<string>(turns.map((turn) => turn.id));
  return visualizations.filter((viz) => viz.turnId === undefined || !turnIds.has(viz.turnId));
};

export const rewindableTurnIds = (
  turns: ReadonlyArray<ThreadTurn>,
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
): ReadonlySet<string> => {
  if (checkpoints.length === 0 || turns.length === 0) return EMPTY_STRING_SET;
  const ids = new Set<string>();
  turns.forEach((turn, index) => {
    if (turn.origin !== "system" && rewindTargetFor(turns, checkpoints, index) !== undefined) {
      ids.add(turn.id);
    }
  });
  return ids;
};

export const turnTimestamp = (
  turns: ReadonlyArray<Pick<ThreadTurn, "startedAt">>,
  index: number,
): string | undefined => {
  const turn = turns[index];
  if (turn === undefined) return undefined;
  const previous = index > 0 ? turns[index - 1]?.startedAt : undefined;
  return shouldShowTurnTimestamp(previous, turn.startedAt)
    ? formatTurnTimestamp(turn.startedAt)
    : undefined;
};

/** Focuses a turn without leaving it focusable, so a later click on its text still blurs to the page. */
const focusOnce = (article: HTMLElement) => {
  article.tabIndex = -1;
  article.addEventListener("blur", () => article.removeAttribute("tabindex"), { once: true });
  article.focus({ preventScroll: true });
};

type GroupableTurn = Pick<ThreadTurn, "id" | "origin">;

interface TurnGroup<T extends GroupableTurn> {
  readonly id: string;
  readonly turns: ReadonlyArray<{ readonly turn: T; readonly index: number }>;
}

/**
 * A system turn joins the prompt before it, so an anchored prompt's reserved height also covers
 * the wake-up reply that follows instead of leaving blank space between them.
 */
export const groupTurns = <T extends GroupableTurn>(
  turns: ReadonlyArray<T>,
  visibleStart: number,
): ReadonlyArray<TurnGroup<T>> => {
  const groups: Array<{ readonly id: string; readonly turns: Array<{ turn: T; index: number }> }> =
    [];
  turns.forEach((turn, index) => {
    const open = groups.at(-1);
    const group =
      open === undefined || turn.origin !== "system" ? { id: turn.id, turns: [] } : open;
    if (group !== open) groups.push(group);
    if (index >= visibleStart) group.turns.push({ turn, index });
  });
  return groups.filter((group) => group.turns.length > 0);
};

type KeyedTurn = Pick<ThreadTurn, "id" | "userMessage">;

export interface TurnKeys {
  readonly threadId: string;
  readonly turns: ReadonlyArray<KeyedTurn>;
  /** A server turn keeps the key of the optimistic copy it replaced, so it doesn't remount. */
  readonly keys: ReadonlyMap<string, string>;
  /** Turns appended since the previous render, which animate in. */
  readonly entering: ReadonlySet<string>;
}

const NOTHING_ENTERING: ReadonlySet<string> = new Set();

export const trackTurnKeys = (
  previous: TurnKeys | null,
  threadId: string,
  turns: ReadonlyArray<KeyedTurn>,
): TurnKeys => {
  if (previous === null || previous.threadId !== threadId) {
    const keys = new Map(turns.map((turn) => [turn.id, turn.id]));
    return { threadId, turns, keys, entering: NOTHING_ENTERING };
  }

  const present = new Set(turns.map((turn) => turn.id));
  const replaced = previous.turns.filter(
    (turn) => isOptimisticTurnId(turn.id) && !present.has(turn.id),
  );
  const lastKnown = turns.findLastIndex((turn) => previous.keys.has(turn.id));
  const keys = new Map<string, string>();
  const entering = new Set<string>();
  for (const [index, turn] of turns.entries()) {
    const known = previous.keys.get(turn.id);
    if (known !== undefined) {
      keys.set(turn.id, known);
      continue;
    }

    const copy = replaced.find((old) => old.userMessage === turn.userMessage);
    if (copy !== undefined) {
      replaced.splice(replaced.indexOf(copy), 1);
      keys.set(turn.id, previous.keys.get(copy.id) ?? copy.id);
      continue;
    }

    keys.set(turn.id, turn.id);
    if (index > lastKnown) entering.add(turn.id);
  }

  return { threadId, turns, keys, entering };
};

const AT_REST: RefObject<HTMLDivElement | null> = createRef();

/** The list's `gap-8`, which a landing turn carries inside its box so the gap opens with it. */
const TURN_GAP_PX = 32;

type TurnLead = "none" | "joins" | "follows";

/**
 * A turn that lands opens from zero height and follows its content until it first comes to rest,
 * so whatever renders after the list rides down with it instead of jumping past it. While it
 * opens it is the only height engine: its reply leaves growth to it, then takes over once it rests.
 * A turn after another carries the gap above it as padding: one that joins a group pulls itself
 * up over the gap, and the first turn of a group that follows leaves that pull to its group.
 */
function TurnReveal({
  entering,
  lead,
  children,
}: {
  readonly entering: boolean;
  readonly lead: TurnLead;
  readonly children: (opening: boolean) => ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion() === true;
  const [opening, setOpening] = useState(entering);
  const [padded] = useState(entering && lead !== "none" && !reduced);
  const travelLeft = use(FollowTravelContext);
  useMeasuredHeight(opening ? box : AT_REST, {
    content,
    fromZero: entering,
    onRest: () => setOpening(false),
    lag: opening ? travelLeft : undefined,
  });

  return (
    <div ref={box} className={cn(padded && lead === "joins" && "-mt-8")}>
      <div ref={content} className={cn("flow-root", padded && "pt-8")}>
        {children(opening)}
      </div>
    </div>
  );
}

/**
 * A group that lands after another pulls up over the list's gap, which its first turn opens. A
 * group can't lay out shorter than zero, so the pull sits here instead of on that turn's box.
 */
function TurnGroup({
  pulls,
  scrollHold,
  anchored,
  overflowReserve,
  children,
}: {
  readonly pulls: boolean;
  /** Its reserve refs size the anchored turn's reserve to the view as the view resizes. */
  readonly scrollHold: ScrollHold;
  readonly anchored: boolean;
  readonly overflowReserve: boolean;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion() === true;
  const [pulled] = useState(pulls && !reduced);

  // `transition-none`: reduced motion's global transition rule would land a new reserve a frame
  // after the scroll that relies on it.
  return (
    <div
      ref={
        anchored && !overflowReserve
          ? scrollHold.anchorReserve(pulled ? TURN_GAP_PX : 0)
          : undefined
      }
      data-turn-group=""
      className={cn(
        "flex flex-col gap-8 transition-none",
        pulled && "-mt-8",
        overflowReserve && "relative",
      )}
    >
      {children}
      {overflowReserve && (
        // An absolute box still extends the scroll range. pb-10 matches the scroller's own
        // bottom padding, which only in-flow content gets.
        <div
          ref={scrollHold.overflowReserve}
          aria-hidden
          data-anchor-reserve=""
          className={cn(
            "pointer-events-none invisible absolute inset-x-0 box-content pb-10 transition-none",
            pulled ? "top-8" : "top-0",
          )}
        />
      )}
    </div>
  );
}

/** What renders after one turn. It only re-renders when the list hands it a new renderer. */
const AfterTurn = memo(function AfterTurn({
  turnId,
  render,
}: {
  readonly turnId: string;
  readonly render: (turnId: string) => ReactNode;
}) {
  return render(turnId);
});

const sameTurns = (track: TurnKeys, threadId: string, turns: ReadonlyArray<KeyedTurn>) =>
  track.threadId === threadId &&
  track.turns.length === turns.length &&
  track.turns.every((turn, index) => turn.id === turns[index]?.id);

interface ThreadTurnListProps {
  readonly turns: ReadonlyArray<ThreadTurn>;
  /** Every turn of the thread. Rewind targets and visualization links also involve hidden turns. */
  readonly allTurns: ReadonlyArray<ThreadTurn>;
  readonly threadId: string;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly scrollHold: ScrollHold;
  readonly anchoredTurnId?: string | null;
  /**
   * `overflow` reserves the anchored turn's height without moving what renders after the list,
   * so a live tail can follow the reply directly with the blank space below it.
   */
  readonly anchorReserve?: "group" | "overflow";
  /** A turn to mount even when it is older than the turns the window holds. */
  readonly revealTurnId?: string | null;
  readonly checkpoints?: ReadonlyArray<ThreadCheckpoint> | undefined;
  readonly visualizations?: ReadonlyArray<ThreadVisualization> | undefined;
  readonly onRewind?: ((turnId: string) => void) | undefined;
  /** False while a turn runs. Turns that can rewind keep one stable handler across renders. */
  readonly canRewind?: boolean;
  readonly renderAfterTurn?: ((turnId: string) => ReactNode) | undefined;
  /** Something renders under the last turn, after the turn or after the list, such as a live tail. */
  readonly lastTurnFollowed?: boolean;
  readonly hidePromptTurnId?: string | null;
  readonly agentPromptAuthor?: string | undefined;
  /** The composer that takes focus back once a permission card is answered. */
  readonly returnFocusId: string;
  readonly onRespondApproval: (
    threadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
}

export function ThreadTurnList({
  turns,
  allTurns,
  threadId,
  scrollRef,
  scrollHold,
  anchoredTurnId = null,
  anchorReserve = "group",
  revealTurnId = null,
  checkpoints = NO_CHECKPOINTS,
  visualizations = NO_VISUALIZATIONS,
  onRewind,
  canRewind = true,
  renderAfterTurn,
  lastTurnFollowed = false,
  hidePromptTurnId = null,
  agentPromptAuthor,
  returnFocusId,
  onRespondApproval,
}: ThreadTurnListProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [track, setTrack] = useState(() => trackTurnKeys(null, threadId, turns));
  const secrets = useSecretRequests(threadId);
  const keyed = sameTurns(track, threadId, turns) ? track : trackTurnKeys(track, threadId, turns);
  if (keyed !== track) setTrack(keyed);
  const keyOf = (turnId: string) => keyed.keys.get(turnId) ?? turnId;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const {
    window: turnWindow,
    earlierCount,
    loadEarlier,
    held,
  } = useTurnWindow({
    threadId,
    total: turns.length,
    scrollRef,
    listRef,
    scrollHold,
    revealIndex: revealTurnId === null ? -1 : turns.findIndex((turn) => turn.id === revealTurnId),
  });
  const showEarlierButtonRef = useRef<HTMLButtonElement | null>(null);

  // The button goes away with the last batch, which would drop its focus to the page.
  const showEarlier = () => {
    const button = showEarlierButtonRef.current;
    const focused = button !== null && button === document.activeElement;
    loadEarlier();
    if (!focused || button.isConnected) return;
    const first = listRef.current?.querySelector<HTMLElement>("article[data-turn-id]");
    if (first) focusOnce(first);
  };

  const sentinelFocus = useEarlierSentinel({
    scrollRef,
    sentinelRef,
    earlierCount,
    onReach: showEarlier,
  });

  const rewindRef = useRef(onRewind);
  useLayoutEffect(() => {
    rewindRef.current = onRewind;
  });
  const rewindTurn = (turnId: string) => rewindRef.current?.(turnId);

  const vizByTurn = groupVisualizationsByTurn(visualizations);
  const unlinked = unlinkedVisualizations(allTurns, visualizations);
  const permissionRequests = hiddenPermissionRequests(allTurns);
  const rewindable =
    onRewind === undefined || checkpoints.length === 0
      ? EMPTY_STRING_SET
      : rewindableTurnIds(allTurns, checkpoints);
  const empty = turns.length === 0 && unlinked.length === 0 && permissionRequests.length === 0;
  const endFollowed = lastTurnFollowed || unlinked.length > 0 || permissionRequests.length > 0;
  if (empty) return null;

  const list = (
    <FollowTravelContext value={scrollHold.travelLeft}>
      <PlaceKeeper window={turnWindow} held={held} scrollHold={scrollHold} />
      <div ref={listRef} data-approval-scope={returnFocusId} className="flex flex-col gap-8">
        {earlierCount > 0 && (
          <div ref={sentinelRef} className="flex justify-center pb-1">
            <button
              ref={showEarlierButtonRef}
              type="button"
              tabIndex={0}
              onClick={showEarlier}
              onFocus={sentinelFocus.onFocus}
              onBlur={sentinelFocus.onBlur}
              className="cursor-pointer rounded-chip border border-line bg-surface px-3 py-1 text-label text-fg-muted outline-none transition-colors hover:border-line-strong hover:text-fg focus-visible:shadow-focus"
            >
              Show earlier messages ({earlierCount} more)
            </button>
          </div>
        )}
        {groupTurns(turns, turnWindow.start).map((group, groupIndex) => {
          const anchored = anchoredTurnId !== null && keyOf(group.id) === keyOf(anchoredTurnId);
          const overflowReserve = anchored && anchorReserve === "overflow";
          const follows = groupIndex > 0 || earlierCount > 0;
          const first = group.turns[0]?.turn.id;
          return (
            <TurnGroup
              key={keyOf(group.id)}
              pulls={follows && first !== undefined && keyed.entering.has(first)}
              scrollHold={scrollHold}
              anchored={anchored}
              overflowReserve={overflowReserve}
            >
              {group.turns.map(({ turn, index }, turnIndex) => (
                <TurnReveal
                  key={keyOf(turn.id)}
                  entering={keyed.entering.has(turn.id)}
                  lead={turnIndex > 0 ? "joins" : follows ? "follows" : "none"}
                >
                  {(opening) => (
                    <>
                      <ThreadTurnView
                        turn={turn}
                        timestamp={
                          // The brief card above already shows when the first prompt was sent.
                          turn.id === hidePromptTurnId ? undefined : turnTimestamp(turns, index)
                        }
                        anchored={anchored}
                        entering={keyed.entering.has(turn.id)}
                        eager={rendersEagerly(turnWindow, index)}
                        visualizations={vizByTurn.get(turn.id) ?? NO_VISUALIZATIONS}
                        onRewind={canRewind && rewindable.has(turn.id) ? rewindTurn : undefined}
                        hidePrompt={turn.id === hidePromptTurnId}
                        agentPromptAuthor={agentPromptAuthor}
                        returnFocusId={returnFocusId}
                        followed={index < turns.length - 1 || endFollowed}
                        awaitingSecret={secrets.requests.length > 0}
                        onRespondApproval={onRespondApproval}
                        opening={opening}
                      />
                      {renderAfterTurn && <AfterTurn turnId={turn.id} render={renderAfterTurn} />}
                    </>
                  )}
                </TurnReveal>
              ))}
            </TurnGroup>
          );
        })}
        {unlinked.length > 0 && (
          <div className="flex flex-col gap-3">
            {unlinked.map((viz) => (
              <ScuttleVizCard key={viz.id} spec={viz.spec} />
            ))}
          </div>
        )}
        <HoldEndContext value={scrollHold.holdEnd}>
          <AnimatePresence initial={false}>
            {permissionRequests.map((approval) => (
              <ApprovalCard
                key={approval.id}
                approval={approval}
                gap="list"
                returnFocusId={returnFocusId}
                onRespond={(input) => onRespondApproval(threadId, approval.id, input)}
              />
            ))}
          </AnimatePresence>
        </HoldEndContext>
        <SecretRequestCards requests={secrets.requests} onAnswer={secrets.answer} />
      </div>
    </FollowTravelContext>
  );

  return (
    <CheckoutFileProvider threadId={threadId}>
      <ViewportRootContext value={scrollRef}>{list}</ViewportRootContext>
    </CheckoutFileProvider>
  );
}
