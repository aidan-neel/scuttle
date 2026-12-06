import { Navigation as NavigationIcon } from "@mynaui/icons-react";
import type {
  AssistantAttachment,
  PendingApproval,
  RespondApprovalInput,
  ThreadCheckpoint,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
import { parseParentSteer } from "@scuttle/shared/crewSteer";
import {
  AnimatePresence,
  type AnimationPlaybackControlsWithThen,
  animate,
  type MotionValue,
  motion,
  useMotionValue,
  usePresence,
} from "motion/react";
import { memo, type ReactNode, type RefObject, use, useEffect, useRef, useState } from "react";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleVizCard } from "@/components/viz/index.ts";
import { formatClockTime } from "@/lib/format.ts";
import { crossfade, fadeAway, spring } from "@/lib/motion.ts";
import { afterReveal } from "@/lib/revealReach.ts";
import { afterLanding, FollowTravelContext, useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { renderEntityText } from "./EntityHoverCards.tsx";
import { ImageAttachmentList, isImageAttachment } from "./ImageAttachments.tsx";
import { unembeddedAttachments } from "./markdownImages.ts";
import { AttachmentGallery, ImageGalleryProvider } from "./MarkdownImageGallery.tsx";
import { MarkdownView, PacedMarkdownView } from "./MarkdownView.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { useSmoothedStream } from "./useSmoothedStream.ts";
import { WorkProgress, workRowLive } from "./WorkProgress.tsx";
import { BOT_GUTTER_AVATAR, BOT_INLINE_AVATAR, BOT_INLINE_ROOM } from "./botGutter.ts";

interface ThreadTurnViewProps {
  readonly turn: ThreadTurn;
  readonly timestamp?: string | undefined;
  readonly anchored?: boolean;
  /** A turn that just arrived, as opposed to one already on the page or loaded from history. */
  readonly entering?: boolean;
  /** The landing turn still opens around this one, so its reply leaves the height to it. */
  readonly opening?: boolean;
  /** Lay the turn out in full even off screen, so its real height can be measured at once. */
  readonly eager?: boolean;
  readonly checkpoint?: ThreadCheckpoint | undefined;
  readonly visualizations?: ReadonlyArray<ThreadVisualization>;
  readonly onRewind?: ((turnId: string) => void) | undefined;
  readonly hidePrompt?: boolean;
  readonly agentPromptAuthor?: string | undefined;
  readonly assistantAvatar?: ReactNode | undefined;
  readonly returnFocusId: string;
  readonly onRespondApproval: (
    threadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
}

const NO_SENT_IMAGES: ReadonlyArray<AssistantAttachment> = [];

/**
 * The reply's inline avatar fades outside the room's height reveal, riding just above the reply's
 * first line as the room opens or closes, so text never slides under it. It stays lit while the
 * live tail's row, which carries the next avatar, opens past half its height, so the Lead's face
 * is lit somewhere on every frame of the hand-off. An arriving face shows only as much as the
 * reply it sits beside, and a leaving one fades out once the view that follows the end lands.
 */
const INLINE_FACE_FADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  transition: crossfade,
} as const;
const INLINE_FACE_EXIT = { ...fadeAway, delay: 0.1 } as const;

const USER_TEXT = { userPlainText: true };

function CheckpointPill({ checkpoint }: { readonly checkpoint: ThreadCheckpoint }) {
  const files = checkpoint.filesChanged === 1 ? "1 file" : `${checkpoint.filesChanged} files`;
  return (
    <span
      title={`Checkpoint #${checkpoint.ordinal} · ${files} changed in this turn`}
      className="inline-flex h-5 items-center gap-1.5 rounded-chip bg-fg/5 px-1.5 font-mono text-[0.6875rem] text-fg-muted tabular-nums"
    >
      <span className="text-success/85">+{checkpoint.insertions}</span>
      <span className="text-danger/85">−{checkpoint.deletions}</span>
      <span className="font-sans text-fg-faint">{files}</span>
    </span>
  );
}

/**
 * Fades a hidden box in once the reveal reaches it, since an opening turn and the scroll that
 * follows it uncover its last rows only after the turn's own entrance fade has ended.
 */
function useRevealFade(target: RefObject<HTMLElement | null>, opacity: MotionValue<number>) {
  useEffect(() => {
    if (opacity.get() === 1) return;
    let fade: AnimationPlaybackControlsWithThen | null = null;
    const cancel = afterReveal(
      () => target.current,
      () => {
        fade = animate(opacity, 1, spring.snappy);
      },
    );
    return () => {
      cancel();
      fade?.stop();
    };
  }, [opacity, target]);
}

/** The work row of a turn that lands, which its opening uncovers last. */
function LandingWorkRow({
  entering,
  children,
}: {
  readonly entering: boolean;
  readonly children: ReactNode;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const opacity = useMotionValue(entering ? 0 : 1);
  useRevealFade(row, opacity);

  return (
    <motion.div ref={row} style={{ opacity }}>
      {children}
    </motion.div>
  );
}

/**
 * A reply that arrives live grows toward its content, so whatever sits below rides down with it.
 * Inside a turn that is still opening, the turn's engine already follows it, so it waits.
 */
function GrowingReply({
  entering,
  opening,
  live,
  opacity,
  children,
}: {
  readonly entering: boolean;
  readonly opening: boolean;
  readonly live: boolean;
  readonly opacity: MotionValue<number>;
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  useRevealFade(content, opacity);
  useMeasuredHeight(box, {
    content: opening ? undefined : content,
    holding: live && !opening,
    fromZero: entering && !opening,
  });

  return (
    <motion.div ref={box} style={{ opacity }}>
      <div ref={content} data-transcript-row="" className="response-prose">
        {children}
      </div>
    </motion.div>
  );
}

/**
 * The Lead's avatar above a reply below the gutter breakpoint, and the room it keeps there. The
 * face takes the reply's `opacity`, so it never shows before the reply's text does.
 */
function InlineAvatar({
  avatar,
  opacity,
}: {
  readonly avatar: ReactNode;
  readonly opacity: MotionValue<number>;
}) {
  const shown = avatar !== null && avatar !== undefined;

  return (
    <>
      <AnimatePresence initial={false}>
        {shown && (
          <HeightReveal key="room" className={cn(BOT_INLINE_ROOM, "mb-0")}>
            <div className="h-8" />
          </HeightReveal>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {shown && <InlineFace key="face" avatar={avatar} opacity={opacity} />}
      </AnimatePresence>
    </>
  );
}

function InlineFace({
  avatar,
  opacity,
}: {
  readonly avatar: ReactNode;
  readonly opacity: MotionValue<number>;
}) {
  const [present, safeToRemove] = usePresence();
  const travelLeft = use(FollowTravelContext);
  const face = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (present || face.current === null) return;
    const element = face.current;
    let fade: AnimationPlaybackControlsWithThen | null = null;
    const cancel = afterLanding(travelLeft, () => {
      fade = animate(element, { opacity: 0 }, INLINE_FACE_EXIT);
      void fade.then(safeToRemove);
    });
    return () => {
      cancel();
      fade?.stop();
    };
  }, [present, travelLeft, safeToRemove]);

  return (
    <motion.div
      ref={face}
      {...INLINE_FACE_FADE}
      className={cn(BOT_INLINE_ROOM, "relative mb-0 h-0")}
    >
      <motion.div
        data-inline-face=""
        style={{ opacity }}
        className={cn(BOT_INLINE_AVATAR, "absolute bottom-2 left-0")}
      >
        {avatar}
      </motion.div>
    </motion.div>
  );
}

/** Spacing lives inside the box, so a live insertion grows from zero instead of adding a gap at once. */
function LiveReveal({
  shown,
  children,
}: {
  readonly shown: boolean;
  readonly children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {shown && <HeightReveal>{children}</HeightReveal>}
    </AnimatePresence>
  );
}

const peerAuthor = (message: string): string | undefined =>
  /^\[Peer message from ([^\]\n]+)\]:/.exec(message)?.[1];

function AgentPromptLabel({ author, steer }: { readonly author: string; readonly steer: boolean }) {
  return (
    <p
      data-steer={steer ? "" : undefined}
      className="flex items-center gap-1.5 px-3.5 text-meta text-fg-muted"
    >
      {steer && <Icon icon={NavigationIcon} className="size-[0.8125rem] shrink-0" />}
      <span>
        {steer ? "Steer from " : "From "}
        <span className="font-medium text-fg-secondary">{author}</span>
      </span>
    </p>
  );
}

export const ThreadTurnView = memo(function ThreadTurnView({
  turn,
  timestamp,
  anchored = false,
  entering = false,
  opening = false,
  eager = false,
  checkpoint,
  visualizations = [],
  hidePrompt = false,
  agentPromptAuthor,
  assistantAvatar,
  returnFocusId,
  onRespondApproval,
}: ThreadTurnViewProps) {
  const imageAttachments = (turn.attachments ?? []).filter(isImageAttachment);
  const sentImages = unembeddedAttachments(
    turn.assistantMessage,
    turn.assistantAttachments ?? NO_SENT_IMAGES,
  );
  const streaming = turn.status === "running";
  const hasAvatar = assistantAvatar !== undefined && assistantAvatar !== null;
  const hasReply = turn.assistantMessage.trim().length > 0;
  const onWorkRow = !hasReply || workRowLive(turn);
  const [repliedAtMount] = useState(hasReply);
  const [liveAtMount] = useState(!hasReply || streaming);
  const replyShown = useMotionValue(repliedAtMount ? 1 : 0);
  const reply = useSmoothedStream(turn.assistantMessage, streaming);
  // A turn that has laid out in full keeps doing so: deferring it later sizes it at the
  // placeholder for a frame, before the browser sees it is in view, and the view jumps.
  const [laidOutInFull, setLaidOutInFull] = useState(false);
  const inFull = streaming || anchored || eager || laidOutInFull;
  if (inFull && !laidOutInFull) setLaidOutInFull(true);
  const replyLive = streaming || reply.typing;
  const isSystem = turn.origin === "system";
  const isAgent = turn.origin === "agent";
  const steer = isAgent ? parseParentSteer(turn.userMessage) : undefined;
  const prompt = steer ?? turn.userMessage;
  const clockTime = isSystem && timestamp === undefined ? formatClockTime(turn.startedAt) : "";
  const questions = turn.approvals.filter(isQuestionApproval);
  const permissions = turn.approvals.filter(
    (approval) => !isQuestionApproval(approval) && approval.status === "pending",
  );
  const renderApproval = (approval: PendingApproval) => (
    <ApprovalCard
      key={approval.id}
      approval={approval}
      returnFocusId={returnFocusId}
      onRespond={(input) => onRespondApproval(turn.threadId, approval.id, input)}
    />
  );

  return (
    <motion.article
      data-turn-id={turn.id}
      initial={entering ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={spring.smooth}
      className={
        inFull
          ? "scroll-mt-6 outline-none focus-visible:shadow-focus"
          : "scroll-mt-6 outline-none focus-visible:shadow-focus [content-visibility:auto] [contain-intrinsic-size:auto_320px]"
      }
    >
      {timestamp !== undefined && timestamp.length > 0 && (
        <p className="mb-6 text-center text-meta text-fg-faint tabular-nums select-none">
          {timestamp}
        </p>
      )}
      {hidePrompt ? null : isSystem ? (
        clockTime.length > 0 && (
          <p className="mb-2 text-center text-meta text-fg-faint tabular-nums">{clockTime}</p>
        )
      ) : (
        <div data-user-message="" className="mb-6 flex flex-col items-end gap-1.5">
          {isAgent && (
            <AgentPromptLabel
              author={peerAuthor(turn.userMessage) ?? agentPromptAuthor ?? "the parent agent"}
              steer={steer !== undefined}
            />
          )}
          {imageAttachments.length > 0 && (
            <ImageAttachmentList
              attachments={imageAttachments}
              className="max-w-[78%] justify-end"
            />
          )}
          <div className="group/prompt flex max-w-[78%] items-start justify-end gap-1">
            {prompt.length > 0 && (
              <div
                data-user-bubble=""
                className={cn(
                  "min-w-0 rounded-canvas bg-bubble px-3.5 py-2 text-[0.90625rem] leading-[1.5] text-fg break-words",
                  !isAgent && "whitespace-pre-wrap",
                )}
              >
                {isAgent ? (
                  <MarkdownView content={prompt} />
                ) : (
                  renderEntityText(turn.userMessage, turn.id, USER_TEXT)
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <LandingWorkRow entering={entering && opening}>
          <WorkProgress turn={turn} lead={hasAvatar && onWorkRow ? assistantAvatar : null} />
        </LandingWorkRow>

        {questions.map(renderApproval)}

        <div className="relative space-y-4 empty:hidden">
          {hasAvatar && !onWorkRow && (
            <span data-lead-slot="" className={cn(BOT_GUTTER_AVATAR, "top-0 h-6 w-0")} />
          )}
          <InlineAvatar
            avatar={hasAvatar && !onWorkRow ? assistantAvatar : null}
            opacity={replyShown}
          />

          <ImageGalleryProvider markdown={turn.assistantMessage} attachments={sentImages}>
            {hasReply && liveAtMount && (
              <GrowingReply
                entering={!repliedAtMount}
                opening={opening}
                live={replyLive}
                opacity={replyShown}
              >
                <PacedMarkdownView
                  content={turn.assistantMessage}
                  text={reply.text}
                  live={replyLive}
                />
              </GrowingReply>
            )}
            {hasReply && !liveAtMount && (
              <div data-transcript-row="" className="response-prose">
                <MarkdownView content={turn.assistantMessage} />
              </div>
            )}
            {sentImages.length > 0 && (
              <div data-sent-images="">
                <AttachmentGallery attachments={sentImages} />
              </div>
            )}
          </ImageGalleryProvider>

          {visualizations.map((viz) => (
            <ScuttleVizCard key={viz.id} spec={viz.spec} className="my-3" />
          ))}

          <AnimatePresence initial={false}>{permissions.map(renderApproval)}</AnimatePresence>
        </div>
      </div>
      <LiveReveal shown={!streaming && checkpoint !== undefined && checkpoint.filesChanged > 0}>
        {checkpoint !== undefined && (
          <div className="flex pt-5">
            <CheckpointPill checkpoint={checkpoint} />
          </div>
        )}
      </LiveReveal>
      <LiveReveal
        shown={turn.status === "failed" && turn.error !== undefined && turn.error.length > 0}
      >
        <div className="pt-4">
          <div className="rounded-card border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-label text-danger">
            {turn.error}
          </div>
        </div>
      </LiveReveal>
    </motion.article>
  );
});
