import type {
  RespondApprovalInput,
  ThreadCheckpoint,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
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
import { rewindTargetFor } from "@/lib/threadDetailReducer.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { hiddenPermissionRequests } from "./conversationTurns.ts";
import { type ImageAttachment, ThreadTurnView, TurnAttachmentLightbox } from "./ThreadTurnView.tsx";

export const INITIAL_VISIBLE_TURNS = 24;
export const LOAD_EARLIER_BATCH = 24;

export function computeInitialVisibleStart(total: number, windowSize: number): number {
  if (total <= 0) return 0;
  return Math.max(0, total - Math.max(0, windowSize));
}

const NO_VISUALIZATIONS: ReadonlyArray<ThreadVisualization> = [];
const NO_CHECKPOINTS: ReadonlyArray<ThreadCheckpoint> = [];
const EMPTY_VIZ_MAP: ReadonlyMap<string, ReadonlyArray<ThreadVisualization>> = new Map();
const EMPTY_CHECKPOINT_MAP: ReadonlyMap<string, ThreadCheckpoint> = new Map();
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export const groupVisualizationsByTurn = (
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

export interface TurnGroup<T extends GroupableTurn> {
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

export function expandVisibleStart(currentStart: number, batchSize: number): number {
  if (currentStart <= 0) return 0;
  return Math.max(0, currentStart - Math.max(0, batchSize));
}

interface ThreadTurnListProps {
  readonly turns: ReadonlyArray<ThreadTurn>;
  /** Every turn of the thread. Rewind targets and visualization links also involve hidden turns. */
  readonly allTurns: ReadonlyArray<ThreadTurn>;
  readonly threadId: string;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly visibleStart: number;
  readonly anchoredTurnId?: string | null;
  readonly anchoredTurnMinHeightPx?: number;
  readonly onLoadEarlier: () => void;
  readonly checkpoints?: ReadonlyArray<ThreadCheckpoint> | undefined;
  readonly visualizations?: ReadonlyArray<ThreadVisualization> | undefined;
  readonly onRewind?: ((turnId: string) => void) | undefined;
  readonly renderAfterTurn?: ((turnId: string) => ReactNode) | undefined;
  /** Belongs to the conversation, not to a turn; it sits inside the last turn's reserved height. */
  readonly endContent?: ReactNode;
  readonly hidePromptTurnId?: string | null;
  readonly agentPromptAuthor?: string | undefined;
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
  visibleStart,
  anchoredTurnId = null,
  anchoredTurnMinHeightPx = 0,
  onLoadEarlier,
  checkpoints = NO_CHECKPOINTS,
  visualizations = NO_VISUALIZATIONS,
  onRewind,
  renderAfterTurn,
  endContent = null,
  hidePromptTurnId = null,
  agentPromptAuthor,
  onRespondApproval,
}: ThreadTurnListProps) {
  const [preview, setPreview] = useState<{
    readonly threadId: string;
    readonly attachment: ImageAttachment;
    readonly src: string | undefined;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [lightboxMounted, setLightboxMounted] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const pendingAnchorRef = useRef<{ readonly height: number; readonly top: number } | null>(null);
  const prevThreadIdRef = useRef(threadId);
  const prevVisibleStartRef = useRef(visibleStart);
  const onLoadEarlierRef = useRef(onLoadEarlier);

  useLayoutEffect(() => {
    onLoadEarlierRef.current = onLoadEarlier;
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const sameThread = prevThreadIdRef.current === threadId;
    const expandedUpward = sameThread && visibleStart < prevVisibleStartRef.current;
    const pending = pendingAnchorRef.current;
    pendingAnchorRef.current = null;
    prevThreadIdRef.current = threadId;
    prevVisibleStartRef.current = visibleStart;

    if (el && expandedUpward && pending !== null) {
      const delta = el.scrollHeight - pending.height;
      if (delta > 0) {
        el.scrollTop = pending.top + delta;
      }
    }
  }, [scrollRef, threadId, visibleStart]);

  useEffect(() => {
    if (visibleStart <= 0) return;
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            pendingAnchorRef.current = { height: root.scrollHeight, top: root.scrollTop };
            onLoadEarlierRef.current();
            break;
          }
        }
      },
      { root, rootMargin: "400px 0px 0px 0px" },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [scrollRef, visibleStart]);

  const handleLoadEarlierClick = () => {
    const el = scrollRef.current;
    if (el) {
      pendingAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
    }
    onLoadEarlier();
  };

  const handlePreviewAttachment = (attachment: ImageAttachment, src: string | undefined) => {
    setLightboxMounted(true);
    setPreview({ threadId, attachment, src });
    setPreviewOpen(true);
  };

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
  if (empty && !endContent) return null;

  return (
    <>
      <div className="flex flex-col gap-8">
        {visibleStart > 0 && (
          <div ref={sentinelRef} className="flex justify-center pb-1">
            <button
              type="button"
              onClick={handleLoadEarlierClick}
              className="cursor-pointer rounded-chip border border-line bg-surface px-3 py-1 text-label text-fg-muted outline-none transition-colors hover:border-line-strong hover:text-fg focus-visible:shadow-focus"
            >
              Show earlier messages ({visibleStart} more)
            </button>
          </div>
        )}
        {groupTurns(turns, visibleStart).map((group, groupIndex, groups) => {
          const anchored = anchoredTurnMinHeightPx > 0 && group.id === anchoredTurnId;
          return (
            <div
              key={group.id}
              className="flex flex-col gap-8"
              style={anchored ? { minHeight: anchoredTurnMinHeightPx } : undefined}
            >
              {group.turns.map(({ turn, index }) => (
                <ThreadTurnView
                  key={turn.id}
                  turn={turn}
                  timestamp={
                    // The brief card above already shows when the first prompt was sent.
                    turn.id === hidePromptTurnId ? undefined : turnTimestamp(turns, index)
                  }
                  anchored={anchored}
                  checkpoint={checkpointByTurn.get(turn.id)}
                  visualizations={vizByTurn.get(turn.id) ?? NO_VISUALIZATIONS}
                  onRewind={rewindable.has(turn.id) ? onRewind : undefined}
                  hidePrompt={turn.id === hidePromptTurnId}
                  agentPromptAuthor={agentPromptAuthor}
                  afterContent={renderAfterTurn?.(turn.id)}
                  onPreviewAttachment={handlePreviewAttachment}
                  onRespondApproval={onRespondApproval}
                />
              ))}
              {groupIndex === groups.length - 1 && endContent}
            </div>
          );
        })}
        {turns.length === 0 && endContent}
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
            onRespond={(input) => onRespondApproval(threadId, approval.id, input)}
          />
        ))}
      </div>
      {(lightboxMounted || preview !== null) && (
        <TurnAttachmentLightbox
          open={previewOpen && preview !== null && preview.threadId === threadId}
          attachment={preview?.attachment ?? null}
          src={preview?.src}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </>
  );
}
