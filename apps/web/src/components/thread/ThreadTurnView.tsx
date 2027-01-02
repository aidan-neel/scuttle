import type {
  AssistantAttachment,
  PendingApproval,
  RespondApprovalInput,
  ThreadCheckpoint,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
import {
  AnimatePresence,
  type AnimationPlaybackControlsWithThen,
  animate,
  type MotionValue,
  motion,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { memo, type ReactNode, type RefObject, use, useEffect, useRef, useState } from "react";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { spring } from "@/lib/motion.ts";
import { afterReveal } from "@/lib/revealReach.ts";
import { useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils";
import { ReceivedAgentMessage, SentAgentMessageList } from "./AgentMessageCard.tsx";
import { extractSentAgentMessages, parseInboundAgentMessage } from "./agentMessageModel.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { DeferredVizCard } from "./DeferredPanels.tsx";
import { unembeddedAttachments } from "./markdownImages.ts";
import { AttachmentGallery, ImageGalleryProvider } from "./MarkdownImageGallery.tsx";
import { MarkdownView, MessageMarkdown } from "./MarkdownView.tsx";
import { TypingBubble, WritingIndicator } from "./PendingReply.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { hasBubble, replyRows } from "./replyRows.ts";
import { TurnChanges } from "./TurnChanges.tsx";
import { SteeringPrompt, UserPrompt } from "./UserPrompt.tsx";
import { transcriptText, useDeliveredReply } from "./useDeliveredReply.ts";
import { WorkProgress } from "./WorkProgress.tsx";

interface ThreadTurnViewProps {
  readonly turn: ThreadTurn;
  readonly checkpoint?: ThreadCheckpoint | undefined;
  readonly latestReply?: boolean;
  readonly pendingSecret?: boolean;
  readonly timestamp?: string | undefined;
  /** A turn that just arrived, as opposed to one already on the page or loaded from history. */
  readonly entering?: boolean;
  /** The landing turn still opens around this one, so its reply leaves the height to it. */
  readonly opening?: boolean;
  /** Lay the turn out in full even off screen, so its real height can be measured at once. */
  readonly eager?: boolean;
  readonly visualizations?: ReadonlyArray<ThreadVisualization>;
  readonly hidePrompt?: boolean;
  readonly agentPromptAuthor?: string | undefined;
  readonly returnFocusId: string;
  readonly onRespondApproval: (
    threadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
}

const NO_SENT_IMAGES: ReadonlyArray<AssistantAttachment> = [];

/**
 * A landing turn rises 8px as it fades in. Reduced motion skips the rise but would still paint the
 * first frame 8px low and then snap up, so it only fades.
 */
const enteringFrom = (reduced: boolean) =>
  reduced ? ({ opacity: 0 } as const) : ({ opacity: 0, y: 8 } as const);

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
function FadingWorkRow({
  className,
  children,
}: {
  readonly className: string | undefined;
  readonly children: ReactNode;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const opacity = useMotionValue(0);
  useRevealFade(row, opacity);

  return (
    <motion.div ref={row} style={{ opacity }} className={cn("empty:hidden", className)}>
      {children}
    </motion.div>
  );
}

function LandingWorkRow({
  entering,
  className,
  children,
}: {
  readonly entering: boolean;
  readonly className: string | undefined;
  readonly children: ReactNode;
}) {
  const [fades] = useState(entering);
  if (!fades)
    return (
      <div style={{ opacity: 1 }} className={cn("empty:hidden", className)}>
        {children}
      </div>
    );

  return <FadingWorkRow className={className}>{children}</FadingWorkRow>;
}

/**
 * A reply that arrives live grows toward its content, so whatever sits below rides down with it.
 * Inside a turn that is still opening, the turn's engine already follows it, so it waits.
 */
function GrowingReply({
  opening,
  live,
  children,
}: {
  readonly opening: boolean;
  readonly live: boolean;
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  useMeasuredHeight(box, {
    content: opening ? undefined : content,
    holding: live && !opening,
  });

  return (
    <div ref={box}>
      <div ref={content} className="flow-root">
        {children}
      </div>
    </div>
  );
}

interface TurnFrameProps {
  readonly turnId: string;
  readonly live: boolean;
  readonly className: string;
  readonly onFocus: () => void;
  readonly children: ReactNode;
}

/** A landing turn rises and fades; every other turn is a plain box that never animates. */
function LandingFrame({ turnId, live, className, onFocus, children }: TurnFrameProps) {
  const reduced = useReducedMotion() === true;

  return (
    <motion.article
      data-turn-id={turnId}
      data-turn-live={live ? "" : undefined}
      initial={enteringFrom(reduced)}
      animate={{ opacity: 1, y: 0 }}
      transition={spring.smooth}
      className={className}
      onFocus={onFocus}
    >
      {children}
    </motion.article>
  );
}

function TurnFrame({ landing, ...frame }: TurnFrameProps & { readonly landing: boolean }) {
  if (landing) return <LandingFrame {...frame} />;

  return (
    <article
      data-turn-id={frame.turnId}
      data-turn-live={frame.live ? "" : undefined}
      className={frame.className}
      onFocus={frame.onFocus}
    >
      {frame.children}
    </article>
  );
}

export const ThreadTurnView = memo(function ThreadTurnView(props: ThreadTurnViewProps) {
  const lead = use(LeadIdentityContext);
  if (lead) return <AgentTurn {...props} />;
  return <TurnContent {...props} replyText={transcriptText(props.turn)} typing={false} />;
});

function AgentTurn(props: ThreadTurnViewProps) {
  const { content, typing } = useDeliveredReply(props.turn, props.pendingSecret);
  return <TurnContent {...props} replyText={content} typing={typing} />;
}

function TurnContent({
  replyText,
  typing,
  turn,
  latestReply,
  pendingSecret = false,
  checkpoint,
  timestamp,
  entering = false,
  opening = false,
  eager = false,
  visualizations = [],
  hidePrompt = false,
  agentPromptAuthor,
  returnFocusId,
  onRespondApproval,
}: ThreadTurnViewProps & { readonly replyText: string; readonly typing: boolean }) {
  const lead = use(LeadIdentityContext);
  const streaming = turn.status === "running";
  const sentImages = unembeddedAttachments(
    replyText,
    turn.assistantAttachments ?? NO_SENT_IMAGES,
    streaming,
  );
  const hasReply = replyText.trim().length > 0;
  // A turn mounts either as a landing one or as a settled one, and keeps that frame for its life.
  const [landing] = useState(entering);
  const [liveAtMount] = useState(streaming);
  const [focused, setFocused] = useState(false);
  // A turn that has laid out in full keeps doing so: deferring it later sizes it at the
  // placeholder for a frame, before the browser sees it is in view, and the view jumps.
  const [laidOutInFull, setLaidOutInFull] = useState(false);
  const inFull = streaming || eager || laidOutInFull;
  if (inFull && !laidOutInFull) setLaidOutInFull(true);
  const isSystem = turn.origin === "system";
  const isAgent = turn.origin === "agent";
  const inboundAgent = isAgent
    ? { ...parseInboundAgentMessage(turn.userMessage, agentPromptAuthor), sender: turn.sender }
    : undefined;
  const sentAgentMessages = extractSentAgentMessages(turn.activities);
  const questions = turn.approvals.filter(isQuestionApproval);
  const following = hasReply || sentImages.length > 0;
  const showsTyping = lead !== null && typing;
  // Before the first words, the work row above already says the thread is busy.
  const showsWriting = lead === null && typing && following;
  const hasMessages =
    showsTyping ||
    following ||
    !!turn.steeringMessages?.length ||
    questions.some((question) => question.status === "resolved");
  const rows = replyRows(replyText, turn.assistantMessage, questions, turn.steeringMessages);
  const avatarRow = lead && latestReply ? rows.findLast(hasBubble) : undefined;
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

  const [firstPermission, setFirstPermission] = useState<"none" | "history" | "live">(
    permissions.length > 0 ? "history" : "none",
  );
  if (firstPermission === "none" && permissions.length > 0) setFirstPermission("live");

  const workAtEnd = !lead && streaming;
  // A lead's row sits in the gap above its reply, so the reply never moves when the row leaves.
  const gapAbove = isSystem ? "-mt-1.5" : isAgent ? "-mt-4" : "-mt-4.5";
  const workRowRoom =
    !lead || hidePrompt ? undefined : turn.status === "failed" ? "mb-2" : gapAbove;
  const work = (
    <LandingWorkRow key="work" entering={landing && opening} className={workRowRoom}>
      <WorkProgress turn={turn} sender={lead?.name} pendingSecret={pendingSecret} />
    </LandingWorkRow>
  );

  const messages = (
    <>
      {rows.map((row) =>
        row.kind === "steer" ? (
          row.message.origin === "agent" ? (
            <ReceivedAgentMessage
              key={row.message.id}
              message={parseInboundAgentMessage(row.message.prompt, agentPromptAuthor)}
              startedAt={row.message.createdAt}
              threadId={turn.threadId}
              entering={false}
            />
          ) : (
            <SteeringPrompt key={row.message.id} prompt={row.message.prompt} />
          )
        ) : row.kind === "question" ? (
          renderApproval(row.approval)
        ) : (
          <div key={row.start} data-transcript-row="" className="response-prose">
            {lead ? (
              <MessageMarkdown
                bubbles
                content={row.text}
                avatar={
                  row === avatarRow && (
                    <div data-reply-avatar="" className="absolute bottom-0 -left-9">
                      <BotIdenticon avatar={lead.avatar} size="chat" />
                    </div>
                  )
                }
              />
            ) : (
              <MarkdownView content={row.text} streaming={streaming && row === rows.at(-1)} />
            )}
          </div>
        ),
      )}
      {sentImages.length > 0 && (
        <div data-sent-images="" className={hasReply ? "mt-4" : undefined}>
          <AttachmentGallery attachments={sentImages} />
        </div>
      )}
      {visualizations.map((viz) => (
        <DeferredVizCard key={viz.id} spec={viz.spec} className="my-3" />
      ))}
      {showsTyping && <TypingBubble key={replyText.length} following={following} />}
      {showsWriting && <WritingIndicator />}
    </>
  );

  return (
    <TurnFrame
      landing={landing}
      turnId={turn.id}
      live={streaming}
      onFocus={() => setFocused(true)}
      className={
        inFull
          ? "scroll-mt-6 outline-none focus-visible:shadow-focus"
          : "scroll-mt-6 outline-none focus-visible:shadow-focus [content-visibility:auto] [contain-intrinsic-size:auto_320px]"
      }
    >
      {lead && timestamp !== undefined && timestamp.length > 0 && (
        <p className="mb-4 text-center text-meta text-fg-faint tabular-nums select-none">
          {timestamp}
        </p>
      )}
      {hidePrompt || turn.continuation || isSystem ? null : inboundAgent !== undefined ? (
        <ReceivedAgentMessage
          message={inboundAgent}
          startedAt={turn.startedAt}
          threadId={turn.threadId}
          entering={landing}
        />
      ) : (
        <UserPrompt turn={turn} focused={focused} />
      )}

      <div className={cn("flex flex-col", !lead && "gap-2")}>
        {!workAtEnd && work}

        {sentAgentMessages.length > 0 && (
          <SentAgentMessageList
            messages={sentAgentMessages}
            threadId={turn.threadId}
            liveMount={liveAtMount}
          />
        )}

        <div
          data-assistant-messages=""
          data-message-bubbles={lead ? "" : undefined}
          className={cn(
            "relative",
            !hasMessages && visualizations.length === 0 && "hidden",
            lead && "ml-9",
          )}
        >
          <ImageGalleryProvider
            markdown={replyText}
            attachments={sentImages}
            threadId={turn.threadId}
          >
            {liveAtMount ? (
              <GrowingReply opening={opening} live={streaming}>
                {messages}
              </GrowingReply>
            ) : (
              messages
            )}
          </ImageGalleryProvider>
        </div>
        {workAtEnd && work}
      </div>
      {checkpoint && (
        <div className={lead ? "ml-9" : "mt-2 -ml-2"}>
          <TurnChanges checkpoint={checkpoint} />
        </div>
      )}
      {firstPermission !== "none" && (
        <AnimatePresence initial={firstPermission === "live"}>
          {permissions.map(renderApproval)}
        </AnimatePresence>
      )}
    </TurnFrame>
  );
}
