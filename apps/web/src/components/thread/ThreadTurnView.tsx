import { Rewind as RewindIcon } from "@mynaui/icons-react";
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
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatClockTime } from "@/lib/format.ts";
import { spring } from "@/lib/motion.ts";
import { afterReveal } from "@/lib/revealReach.ts";
import { useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils";
import { ReceivedAgentMessage, SentAgentMessageList } from "./AgentMessageCard.tsx";
import { extractSentAgentMessages, parseInboundAgentMessage } from "./agentMessageModel.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { DeferredVizCard } from "./DeferredPanels.tsx";
import { ImageAttachmentList, isImageAttachment } from "./ImageAttachments.tsx";
import { unembeddedAttachments } from "./markdownImages.ts";
import { AttachmentGallery, ImageGalleryProvider } from "./MarkdownImageGallery.tsx";
import { MarkdownView, MessageMarkdown } from "./MarkdownView.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { hasBubble, replyRows } from "./replyRows.ts";
import { TurnChanges } from "./TurnChanges.tsx";
import { UserPromptText } from "./UserPromptText.tsx";
import { transcriptText, useDeliveredReply } from "./useDeliveredReply.ts";
import { WorkProgress } from "./WorkProgress.tsx";

interface ThreadTurnViewProps {
  readonly turn: ThreadTurn;
  readonly checkpoint?: ThreadCheckpoint | undefined;
  readonly latestReply?: boolean;
  readonly pendingSecret?: boolean;
  readonly timestamp?: string | undefined;
  readonly anchored?: boolean;
  /** A turn that just arrived, as opposed to one already on the page or loaded from history. */
  readonly entering?: boolean;
  /** The landing turn still opens around this one, so its reply leaves the height to it. */
  readonly opening?: boolean;
  /** Lay the turn out in full even off screen, so its real height can be measured at once. */
  readonly eager?: boolean;
  readonly visualizations?: ReadonlyArray<ThreadVisualization>;
  readonly onRewind?: ((turnId: string) => void) | undefined;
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
function FadingWorkRow({ children }: { readonly children: ReactNode }) {
  const row = useRef<HTMLDivElement | null>(null);
  const opacity = useMotionValue(0);
  useRevealFade(row, opacity);

  return (
    <motion.div ref={row} style={{ opacity }} className="empty:hidden">
      {children}
    </motion.div>
  );
}

function LandingWorkRow({
  entering,
  children,
}: {
  readonly entering: boolean;
  readonly children: ReactNode;
}) {
  const [fades] = useState(entering);
  if (!fades)
    return (
      <div style={{ opacity: 1 }} className="empty:hidden">
        {children}
      </div>
    );

  return <FadingWorkRow>{children}</FadingWorkRow>;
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

function TypingBubble({ following }: { readonly following: boolean }) {
  return (
    <div
      role="status"
      aria-label="Typing"
      data-typing-bubble=""
      data-following={following ? "" : undefined}
    >
      <span />
      <span />
      <span />
    </div>
  );
}

interface TurnFrameProps {
  readonly turnId: string;
  readonly live: boolean;
  readonly className: string;
  readonly children: ReactNode;
}

/** A landing turn rises and fades; every other turn is a plain box that never animates. */
function LandingFrame({ turnId, live, className, children }: TurnFrameProps) {
  const reduced = useReducedMotion() === true;

  return (
    <motion.article
      data-turn-id={turnId}
      data-turn-live={live ? "" : undefined}
      initial={enteringFrom(reduced)}
      animate={{ opacity: 1, y: 0 }}
      transition={spring.smooth}
      className={className}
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
  anchored = false,
  entering = false,
  opening = false,
  eager = false,
  visualizations = [],
  onRewind,
  hidePrompt = false,
  agentPromptAuthor,
  returnFocusId,
  onRespondApproval,
}: ThreadTurnViewProps & { readonly replyText: string; readonly typing: boolean }) {
  const lead = use(LeadIdentityContext);
  const lensAttachmentIndices = new Set(
    (turn.promptChips ?? []).flatMap((span) =>
      span.chip.kind === "lens" ? [span.chip.attachment] : [],
    ),
  );
  const imageAttachments = (turn.attachments ?? [])
    .filter((_, index) => !lensAttachmentIndices.has(index))
    .filter(isImageAttachment);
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
  // A turn that has laid out in full keeps doing so: deferring it later sizes it at the
  // placeholder for a frame, before the browser sees it is in view, and the view jumps.
  const [laidOutInFull, setLaidOutInFull] = useState(false);
  const inFull = streaming || anchored || eager || laidOutInFull;
  if (inFull && !laidOutInFull) setLaidOutInFull(true);
  const isSystem = turn.origin === "system";
  const isAgent = turn.origin === "agent";
  const inboundAgent = isAgent
    ? parseInboundAgentMessage(turn.userMessage, agentPromptAuthor)
    : undefined;
  const sentAgentMessages = lead ? extractSentAgentMessages(turn.activities) : [];
  const showBubble = turn.userMessage.length > 0 || (turn.promptChips?.length ?? 0) > 0;
  const clockTime = isSystem && timestamp === undefined ? formatClockTime(turn.startedAt) : "";
  const questions = turn.approvals.filter(isQuestionApproval);
  const hasMessages =
    typing ||
    hasReply ||
    sentImages.length > 0 ||
    questions.some((question) => question.status === "resolved");
  const rows = replyRows(replyText, turn.assistantMessage, questions);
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
  const work = (
    <LandingWorkRow key="work" entering={landing && opening}>
      <WorkProgress turn={turn} sender={lead?.name} pendingSecret={pendingSecret} />
    </LandingWorkRow>
  );

  const messages = (
    <>
      {rows.map((row) =>
        row.kind === "question" ? (
          renderApproval(row.approval)
        ) : (
          <div key={row.start} data-transcript-row="" className="response-prose">
            {lead ? (
              <MessageMarkdown
                bubbles
                content={row.text}
                avatar={
                  row === avatarRow && (
                    <div data-reply-avatar="" className="absolute bottom-0 -left-8">
                      <BotIdenticon avatar={lead.avatar} size="md" />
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
      {typing && (
        <TypingBubble key={replyText.length} following={hasReply || sentImages.length > 0} />
      )}
    </>
  );

  return (
    <TurnFrame
      landing={landing}
      turnId={turn.id}
      live={streaming}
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
      ) : inboundAgent !== undefined && lead ? (
        <ReceivedAgentMessage
          message={inboundAgent}
          startedAt={turn.startedAt}
          entering={landing}
          onRewind={onRewind ? () => onRewind(turn.id) : undefined}
        />
      ) : (
        <div
          data-user-message=""
          className={cn("flex flex-col items-end gap-1.5", lead ? "mb-1" : "mb-6")}
        >
          {imageAttachments.length > 0 && (
            <ImageAttachmentList
              attachments={imageAttachments}
              className="max-w-[78%] justify-end"
            />
          )}
          <div className="group/prompt relative flex max-w-[78%] items-start justify-end pl-1">
            {onRewind && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Rewind to before this message"
                title="Rewind to before this message"
                onClick={() => onRewind(turn.id)}
                className={cn(
                  "mt-1 opacity-0 transition-opacity duration-(--dur-hover) group-hover/prompt:opacity-100 focus-visible:opacity-100 active:scale-[0.94] [@media(hover:none)]:opacity-100",
                  showBubble && "absolute top-0 right-full",
                )}
              >
                <Icon icon={RewindIcon} />
              </Button>
            )}
            {showBubble && (
              <div
                data-user-bubble=""
                className={cn(
                  "min-w-0 break-words",
                  !inboundAgent && "whitespace-pre-wrap",
                  lead
                    ? "rounded-[9px] bg-primary px-3 py-1.5 text-sm leading-5 text-on-primary"
                    : "rounded-canvas bg-bubble px-3.5 py-2 text-[0.90625rem] leading-[1.5] text-fg",
                )}
              >
                {inboundAgent ? (
                  <>
                    <p
                      data-steer={inboundAgent.kind === "steer" ? "" : undefined}
                      className="mb-1 text-label text-fg-muted"
                    >
                      {inboundAgent.kind === "steer" ? "Steer from" : "Received message from"}{" "}
                      <span className="font-medium text-fg">{inboundAgent.rawAuthor}</span>
                    </p>
                    <MarkdownView content={inboundAgent.body} />
                  </>
                ) : (
                  <UserPromptText turn={turn} />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        {!workAtEnd && work}

        {sentAgentMessages.length > 0 && (
          <SentAgentMessageList
            messages={sentAgentMessages}
            liveMount={liveAtMount}
            className={lead ? "ml-8" : undefined}
          />
        )}

        <div
          data-assistant-messages=""
          className={cn(
            "relative",
            !hasMessages && visualizations.length === 0 && "hidden",
            lead && "ml-8",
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
        <div className={lead ? "ml-8" : undefined}>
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
