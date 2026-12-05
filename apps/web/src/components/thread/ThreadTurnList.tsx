import type {
  RespondApprovalInput,
  ThreadCheckpoint,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
import {
  type AnimationPlaybackControls,
  animate,
  motion,
  motionValue,
  useReducedMotion,
} from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ScuttleVizCard } from "@/components/viz/index.ts";
import { formatTurnTimestamp, shouldShowTurnTimestamp } from "@/lib/format.ts";
import { spring } from "@/lib/motion.ts";
import { isOptimisticTurnId, rewindTargetFor } from "@/lib/threadDetailReducer.ts";
import { cn } from "@/lib/utils.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { hiddenPermissionRequests } from "./conversationTurns.ts";
import { ThreadTurnView } from "./ThreadTurnView.tsx";
import type { ScrollHold } from "./useStickToBottom.ts";
import { inFirstPaint } from "./turnWindow.ts";
import { useTurnWindow } from "./useTurnWindow.ts";

const NO_VISUALIZATIONS: ReadonlyArray<ThreadVisualization> = [];
const NO_CHECKPOINTS: ReadonlyArray<ThreadCheckpoint> = [];
const EMPTY_VIZ_MAP: ReadonlyMap<string, ReadonlyArray<ThreadVisualization>> = new Map();
const EMPTY_CHECKPOINT_MAP: ReadonlyMap<string, ThreadCheckpoint> = new Map();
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

/** The list's `gap-8`, which a landing turn eases in instead of taking in one frame. */
const TURN_GAP_PX = 32;

/**
 * A turn that lands opens from zero height and follows its content as it fills in, so whatever
 * renders after the list rides down with it instead of jumping past it. It clips only while it
 * opens: the gutter avatar and focus rings overflow it at rest.
 */
function TurnReveal({
  entering,
  joining,
  children,
}: {
  readonly entering: boolean;
  readonly joining: boolean;
  readonly children: ReactNode;
}) {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion() === true;
  const [opens] = useState(entering && !reduced);
  const [lead] = useState(joining ? -TURN_GAP_PX : 0);

  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!opens || box === null || content === null) return;
    const height = motionValue(0);
    const margin = motionValue(lead);
    const unsubscribe = [
      height.on("change", (value) => {
        box.style.height = `${value}px`;
      }),
      margin.on("change", (value) => {
        box.style.marginTop = `${value}px`;
      }),
    ];
    const release = () => {
      box.style.height = "";
      box.style.marginTop = "";
      box.style.overflowY = "";
    };
    let easing: AnimationPlaybackControls | null = null;
    const resized = new ResizeObserver(() => {
      const run = animate(height, content.offsetHeight, {
        ...spring.snappy,
        onComplete: () => {
          if (easing !== run) return;
          resized.disconnect();
          release();
        },
      });
      easing = run;
    });
    box.style.overflowY = "clip";
    box.style.height = "0px";
    box.style.marginTop = `${margin.get()}px`;
    const settling = animate(margin, 0, spring.snappy);
    resized.observe(content);
    return () => {
      resized.disconnect();
      easing?.stop();
      settling.stop();
      for (const stop of unsubscribe) stop();
      release();
    };
  }, [opens, lead]);

  return (
    <div ref={outer}>
      <div ref={inner}>{children}</div>
    </div>
  );
}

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
  readonly anchoredTurnMinHeightPx?: number;
  /**
   * `overflow` reserves the anchored turn's height without moving what renders after the list,
   * so a live tail can follow the reply directly with the blank space below it.
   */
  readonly anchorReserve?: "group" | "overflow";
  readonly checkpoints?: ReadonlyArray<ThreadCheckpoint> | undefined;
  readonly visualizations?: ReadonlyArray<ThreadVisualization> | undefined;
  readonly onRewind?: ((turnId: string) => void) | undefined;
  readonly renderAfterTurn?: ((turnId: string) => ReactNode) | undefined;
  readonly renderAssistantAvatar?: ((turnId: string) => ReactNode) | undefined;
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
  anchoredTurnMinHeightPx = 0,
  anchorReserve = "group",
  checkpoints = NO_CHECKPOINTS,
  visualizations = NO_VISUALIZATIONS,
  onRewind,
  renderAfterTurn,
  renderAssistantAvatar,
  hidePromptTurnId = null,
  agentPromptAuthor,
  returnFocusId,
  onRespondApproval,
}: ThreadTurnListProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion() === true;
  const [track, setTrack] = useState(() => trackTurnKeys(null, threadId, turns));
  const keyed = sameTurns(track, threadId, turns) ? track : trackTurnKeys(track, threadId, turns);
  if (keyed !== track) setTrack(keyed);
  const keyOf = (turnId: string) => keyed.keys.get(turnId) ?? turnId;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const {
    window: turnWindow,
    earlierCount,
    loadEarlier,
  } = useTurnWindow({
    threadId,
    total: turns.length,
    scrollRef,
    listRef,
    scrollHold,
  });
  const loadEarlierRef = useRef(loadEarlier);

  useLayoutEffect(() => {
    loadEarlierRef.current = loadEarlier;
  });

  useEffect(() => {
    if (earlierCount <= 0) return;
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadEarlierRef.current();
      },
      { root, rootMargin: "400px 0px 0px 0px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [scrollRef, earlierCount]);

  const vizByTurn = groupVisualizationsByTurn(visualizations);
  const unlinked = unlinkedVisualizations(allTurns, visualizations);
  const permissionRequests = hiddenPermissionRequests(allTurns);
  const rewindable =
    onRewind === undefined || checkpoints.length === 0
      ? EMPTY_STRING_SET
      : rewindableTurnIds(allTurns, checkpoints);
  let checkpointByTurn = EMPTY_CHECKPOINT_MAP;
  if (checkpoints.length > 0) {
    const map = new Map<string, ThreadCheckpoint>();
    for (const cp of checkpoints) {
      if (cp.turnId !== undefined) map.set(cp.turnId, cp);
    }
    checkpointByTurn = map;
  }

  const empty = turns.length === 0 && unlinked.length === 0 && permissionRequests.length === 0;
  if (empty) return null;

  return (
    <div ref={listRef} data-approval-scope={returnFocusId} className="flex flex-col gap-8">
      {earlierCount > 0 && (
        <div ref={sentinelRef} className="flex justify-center pb-1">
          <button
            type="button"
            onClick={loadEarlier}
            className="cursor-pointer rounded-chip border border-line bg-surface px-3 py-1 text-label text-fg-muted outline-none transition-colors hover:border-line-strong hover:text-fg focus-visible:shadow-focus"
          >
            Show earlier messages ({earlierCount} more)
          </button>
        </div>
      )}
      {groupTurns(turns, turnWindow.start).map((group, groupIndex) => {
        const anchored = anchoredTurnMinHeightPx > 0 && group.id === anchoredTurnId;
        const overflowReserve = anchored && anchorReserve === "overflow";
        const follows = groupIndex > 0 || earlierCount > 0;
        return (
          <motion.div
            key={keyOf(group.id)}
            data-turn-group=""
            initial={
              follows && !reduced && keyed.entering.has(group.id)
                ? { marginTop: -TURN_GAP_PX }
                : false
            }
            animate={{ marginTop: 0 }}
            transition={spring.snappy}
            className={cn("flex flex-col gap-8", overflowReserve && "relative")}
            style={{
              minHeight: anchored && !overflowReserve ? anchoredTurnMinHeightPx : undefined,
            }}
          >
            {group.turns.map(({ turn, index }, turnIndex) => (
              <TurnReveal
                key={keyOf(turn.id)}
                entering={keyed.entering.has(turn.id)}
                joining={turnIndex > 0}
              >
                <ThreadTurnView
                  turn={turn}
                  timestamp={
                    // The brief card above already shows when the first prompt was sent.
                    turn.id === hidePromptTurnId ? undefined : turnTimestamp(turns, index)
                  }
                  anchored={anchored}
                  entering={keyed.entering.has(turn.id)}
                  eager={inFirstPaint(turnWindow, index)}
                  checkpoint={checkpointByTurn.get(turn.id)}
                  visualizations={vizByTurn.get(turn.id) ?? NO_VISUALIZATIONS}
                  onRewind={rewindable.has(turn.id) ? onRewind : undefined}
                  hidePrompt={turn.id === hidePromptTurnId}
                  agentPromptAuthor={agentPromptAuthor}
                  afterContent={renderAfterTurn?.(turn.id)}
                  assistantAvatar={renderAssistantAvatar?.(turn.id)}
                  returnFocusId={returnFocusId}
                  onRespondApproval={onRespondApproval}
                />
              </TurnReveal>
            ))}
            {overflowReserve && (
              // An absolute box still extends the scroll range. pb-10 matches the scroller's own
              // bottom padding, which only in-flow content gets.
              <div
                aria-hidden
                data-anchor-reserve=""
                className="pointer-events-none invisible absolute inset-x-0 top-0 box-content pb-10"
                style={{ minHeight: anchoredTurnMinHeightPx }}
              />
            )}
          </motion.div>
        );
      })}
      {unlinked.length > 0 && (
        <div className="flex flex-col gap-3">
          {unlinked.map((viz) => (
            <ScuttleVizCard key={viz.id} spec={viz.spec} />
          ))}
        </div>
      )}
      {permissionRequests.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          returnFocusId={returnFocusId}
          onRespond={(input) => onRespondApproval(threadId, approval.id, input)}
        />
      ))}
    </div>
  );
}
