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
  type AnimationPlaybackControls,
  animate,
  motion,
  motionValue,
  useReducedMotion,
} from "motion/react";
import { memo, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleVizCard } from "@/components/viz/index.ts";
import { formatClockTime } from "@/lib/format.ts";
import { heightReveal, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { renderEntityText } from "./EntityHoverCards.tsx";
import { ImageAttachmentList, isImageAttachment } from "./ImageAttachments.tsx";
import { unembeddedAttachments } from "./markdownImages.ts";
import { AttachmentGallery, ImageGalleryProvider } from "./MarkdownImageGallery.tsx";
import { MarkdownView } from "./MarkdownView.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { WorkProgress } from "./WorkProgress.tsx";
import { BOT_GUTTER_AVATAR, BOT_INLINE_AVATAR, BOT_LEAD_AVATAR_LAYOUT_ID } from "./botGutter.ts";

interface ThreadTurnViewProps {
  readonly turn: ThreadTurn;
  readonly timestamp?: string | undefined;
  readonly anchored?: boolean;
  /** A turn that just arrived, as opposed to one already on the page or loaded from history. */
  readonly entering?: boolean;
  /** Lay the turn out in full even off screen, so its real height can be measured at once. */
  readonly eager?: boolean;
  readonly checkpoint?: ThreadCheckpoint | undefined;
  readonly visualizations?: ReadonlyArray<ThreadVisualization>;
  readonly onRewind?: ((turnId: string) => void) | undefined;
  readonly hidePrompt?: boolean;
  readonly agentPromptAuthor?: string | undefined;
  readonly afterContent?: ReactNode;
  readonly assistantAvatar?: ReactNode | undefined;
  readonly returnFocusId: string;
  readonly onRespondApproval: (
    threadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
}

const NO_SENT_IMAGES: ReadonlyArray<AssistantAttachment> = [];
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
 * A reply that arrives live eases its height toward its content, so whatever sits below it
 * rides down in step with each new line instead of jumping or overlapping it. It holds an
 * explicit height while text still types in, and has no inline height or clip at rest.
 */
function GrowingReply({
  entering,
  streaming,
  children,
}: {
  readonly entering: boolean;
  readonly streaming: boolean;
  readonly children: ReactNode;
}) {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion() === true;
  const [follows] = useState(entering || streaming);
  const [startsEmpty] = useState(entering);

  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (box === null || content === null || !follows || reduced) return;
    const height = motionValue(startsEmpty ? 0 : content.offsetHeight);
    const paint = (value: number) => {
      box.style.height = `${value}px`;
    };
    const release = () => {
      box.style.height = "";
      box.style.overflowY = "";
    };
    let target = height.get();
    let easing: AnimationPlaybackControls | null = null;
    const settle = () => {
      if (easing === null && content.querySelector("[data-streaming]") === null) release();
    };
    const resized = new ResizeObserver(() => {
      if (content.offsetHeight === target) return;
      target = content.offsetHeight;
      box.style.overflowY = "clip";
      paint(height.get());
      const run = animate(height, target, {
        ...spring.snappy,
        onComplete: () => {
          if (easing !== run) return;
          easing = null;
          settle();
        },
      });
      easing = run;
    });
    const typed = new MutationObserver(settle);
    const unsubscribe = height.on("change", paint);
    box.style.overflowY = "clip";
    paint(height.get());
    resized.observe(content);
    typed.observe(content, {
      attributes: true,
      attributeFilter: ["data-streaming"],
      subtree: true,
    });
    return () => {
      resized.disconnect();
      typed.disconnect();
      easing?.stop();
      unsubscribe();
      release();
    };
  }, [follows, reduced, startsEmpty]);

  return (
    <motion.div
      ref={outer}
      initial={entering ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={spring.snappy}
    >
      <div ref={inner} className="response-prose">
        {children}
      </div>
    </motion.div>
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
  eager = false,
  checkpoint,
  visualizations = [],
  hidePrompt = false,
  agentPromptAuthor,
  afterContent = null,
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
  const [repliedAtMount] = useState(hasReply);
  const isSystem = turn.origin === "system";
  const isAgent = turn.origin === "agent";
  const steer = isAgent ? parseParentSteer(turn.userMessage) : undefined;
  const prompt = steer ?? turn.userMessage;
  const clockTime = isSystem && timestamp === undefined ? formatClockTime(turn.startedAt) : "";
  const questions = turn.approvals.filter(isQuestionApproval);
  const permissions = turn.approvals.filter((approval) => !isQuestionApproval(approval));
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
        streaming || anchored || eager
          ? "scroll-mt-6"
          : "scroll-mt-6 [content-visibility:auto] [contain-intrinsic-size:auto_320px]"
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

      <div className="space-y-4">
        <div className="py-1.5">
          <WorkProgress turn={turn} />
        </div>

        <div className="relative space-y-4 empty:hidden">
          {hasAvatar && (
            <motion.div
              data-bot-gutter=""
              layoutId={BOT_LEAD_AVATAR_LAYOUT_ID}
              transition={spring.layout}
              className={cn(BOT_GUTTER_AVATAR, "top-0.5")}
            >
              {assistantAvatar}
            </motion.div>
          )}
          <AnimatePresence initial={false}>
            {hasAvatar && hasReply && (
              <motion.div
                key="inline-avatar"
                {...heightReveal}
                className={cn(BOT_INLINE_AVATAR, "mb-0 overflow-y-clip")}
              >
                <div className="pb-2">{assistantAvatar}</div>
              </motion.div>
            )}
          </AnimatePresence>

          {questions.map(renderApproval)}

          <ImageGalleryProvider markdown={turn.assistantMessage} attachments={sentImages}>
            {hasReply && (
              <GrowingReply entering={!repliedAtMount} streaming={streaming}>
                <MarkdownView content={turn.assistantMessage} streaming={streaming} />
              </GrowingReply>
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

          {permissions.map(renderApproval)}

          {!streaming && checkpoint !== undefined && checkpoint.filesChanged > 0 && (
            <div className="flex pt-1">
              <CheckpointPill checkpoint={checkpoint} />
            </div>
          )}

          {turn.status === "failed" && turn.error && (
            <div className="rounded-card border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-label text-danger">
              {turn.error}
            </div>
          )}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {afterContent !== null && (
          <motion.div key="after" {...heightReveal} className="overflow-y-clip">
            {afterContent}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
});
