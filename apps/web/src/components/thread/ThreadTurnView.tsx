import { Dialog } from "@base-ui/react/dialog";
import { X as XIcon, Image as ImageIcon, Rewind as RewindIcon } from "@mynaui/icons-react";
import type {
  AssistantAttachment,
  RespondApprovalInput,
  ThreadAttachment,
  ThreadCheckpoint,
  ThreadTurn,
  ThreadVisualization,
} from "@scuttle/contracts";
import { memo, type ReactNode, useState } from "react";
import { Skeleton } from "skullet/react";
import { formatByteSize } from "@/components/home/composerEmbeds.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleVizCard } from "@/components/viz/index.ts";
import { formatClockTime } from "@/lib/format.ts";
import { ApprovalCard } from "./ApprovalCard.tsx";
import { renderEntityText } from "./EntityHoverCards.tsx";
import { unembeddedAttachments } from "./markdownImages.ts";
import { AttachmentGallery, ImageGalleryProvider } from "./MarkdownImageGallery.tsx";
import { MarkdownView } from "./MarkdownView.tsx";
import { useAttachmentSrc } from "./useAttachmentSrc.ts";
import { WorkProgress } from "./WorkProgress.tsx";

interface ThreadTurnViewProps {
  readonly turn: ThreadTurn;
  readonly timestamp?: string | undefined;
  readonly anchored?: boolean;
  readonly checkpoint?: ThreadCheckpoint | undefined;
  readonly visualizations?: ReadonlyArray<ThreadVisualization>;
  readonly onRewind?: ((turnId: string) => void) | undefined;
  readonly hidePrompt?: boolean;
  readonly agentPromptAuthor?: string | undefined;
  readonly afterContent?: ReactNode;
  readonly onPreviewAttachment: (attachment: ImageAttachment, src: string | undefined) => void;
  readonly onRespondApproval: (
    threadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
}

const NO_SENT_IMAGES: ReadonlyArray<AssistantAttachment> = [];
const USER_TEXT = { userPlainText: true };

export type ImageAttachment = ThreadAttachment & { readonly id: string };

const isImageAttachment = (att: ThreadAttachment): att is ImageAttachment =>
  typeof att.id === "string" &&
  att.id.length > 0 &&
  (att.kind === "image" || att.mimeType?.startsWith("image/") === true);

function TurnImageThumbnail({
  attachment,
  src,
  onPreview,
}: {
  readonly attachment: ImageAttachment;
  readonly src: string | undefined;
  readonly onPreview: () => void;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <button
      type="button"
      onClick={onPreview}
      aria-label={`Preview ${attachment.name}`}
      title={
        attachment.sizeBytes !== undefined
          ? `${attachment.name} · ${formatByteSize(attachment.sizeBytes)}`
          : attachment.name
      }
      className="group relative cursor-pointer overflow-hidden rounded-card border border-edge/60 bg-panel transition-[border-color,opacity] duration-(--dur-hover) hover:border-edge-strong focus-visible:outline-none focus-visible:shadow-focus"
    >
      {src && !failed ? (
        <img
          src={src}
          alt={attachment.name}
          loading="lazy"
          onError={() => setFailed(true)}
          className="block max-h-40 max-w-56 object-cover transition-opacity duration-(--dur-hover) group-hover:opacity-90"
        />
      ) : (
        <span className="flex items-center gap-1.5 px-2.5 py-1.5 text-meta text-fg-secondary">
          <Icon icon={ImageIcon} className="size-[0.9375rem] text-fg-muted" />
          <span className="max-w-44 truncate">{attachment.name}</span>
        </span>
      )}
    </button>
  );
}

export function TurnAttachmentLightbox({
  open,
  attachment,
  src,
  onClose,
}: {
  readonly open?: boolean;
  readonly attachment: ImageAttachment | null;
  readonly src: string | undefined;
  readonly onClose: () => void;
}) {
  const meta = attachment
    ? [
        attachment.mimeType,
        attachment.sizeBytes !== undefined ? formatByteSize(attachment.sizeBytes) : undefined,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  return (
    <DialogShell
      open={open ?? attachment !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(52rem,calc(100vw-2rem))]"
    >
      {attachment && (
        <>
          <header className="flex h-11 shrink-0 items-center gap-2 border-b border-dialog-line pr-1.5 pl-4">
            <Icon icon={ImageIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
            <Dialog.Title className="min-w-0 truncate text-label font-medium text-fg">
              {attachment.name}
            </Dialog.Title>
            {meta.length > 0 && (
              <Dialog.Description className="shrink-0 truncate text-meta text-fg-muted tabular-nums">
                {meta}
              </Dialog.Description>
            )}
            <span className="flex-1" />
            <Dialog.Close
              aria-label="Close preview"
              render={<Button type="button" variant="ghost" size="icon" />}
            >
              <Icon icon={XIcon} />
            </Dialog.Close>
          </header>
          <div className="flex min-h-0 flex-1 items-center justify-center bg-black/20 p-4">
            <Skeleton loading={src === null} label="Loading image">
              {src ? (
                <img
                  src={src}
                  alt={attachment.name}
                  className="max-h-[min(75dvh,48rem)] max-w-full rounded-row object-contain"
                />
              ) : (
                <div>
                  <span skullet-own="" hidden />
                  <div
                    skullet-block=""
                    className="h-[min(50dvh,24rem)] w-[min(70vw,36rem)] rounded-row"
                  />
                </div>
              )}
            </Skeleton>
          </div>
          <footer className="flex h-12 shrink-0 items-center justify-end border-t border-dialog-line px-3">
            <Button type="button" variant="secondary" size="md" onClick={onClose}>
              Done
            </Button>
          </footer>
        </>
      )}
    </DialogShell>
  );
}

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

const peerAuthor = (message: string): string | undefined =>
  /^\[Peer message from ([^\]\n]+)\]:/.exec(message)?.[1];

export const ThreadTurnView = memo(function ThreadTurnView({
  turn,
  timestamp,
  anchored = false,
  checkpoint,
  visualizations = [],
  onRewind,
  hidePrompt = false,
  agentPromptAuthor,
  afterContent = null,
  onPreviewAttachment,
  onRespondApproval,
}: ThreadTurnViewProps) {
  const imageAttachments = (turn.attachments ?? []).filter(isImageAttachment);
  const srcFor = useAttachmentSrc(imageAttachments.length > 0);
  const sentImages = unembeddedAttachments(
    turn.assistantMessage,
    turn.assistantAttachments ?? NO_SENT_IMAGES,
  );
  const streaming = turn.status === "running";
  const isSystem = turn.origin === "system";
  const clockTime = isSystem && timestamp === undefined ? formatClockTime(turn.startedAt) : "";

  return (
    <article
      data-turn-id={turn.id}
      className={
        streaming || anchored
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
          {turn.origin === "agent" && (
            <p className="text-meta text-fg-muted">
              From {peerAuthor(turn.userMessage) ?? agentPromptAuthor ?? "the parent agent"}
            </p>
          )}
          {imageAttachments.length > 0 && (
            <div className="flex max-w-[78%] flex-wrap justify-end gap-2">
              {imageAttachments.map((att) => (
                <TurnImageThumbnail
                  key={att.id}
                  attachment={att}
                  src={srcFor(att.id)}
                  onPreview={() => onPreviewAttachment(att, srcFor(att.id))}
                />
              ))}
            </div>
          )}
          <div className="group/prompt flex max-w-[78%] items-start justify-end gap-1">
            {onRewind && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Rewind to before this message"
                title="Rewind to before this message"
                onClick={() => onRewind(turn.id)}
                className="mt-1 opacity-0 transition-opacity duration-(--dur-hover) group-hover/prompt:opacity-100 focus-visible:opacity-100 active:scale-[0.94] [@media(hover:none)]:opacity-100"
              >
                <Icon icon={RewindIcon} />
              </Button>
            )}
            {turn.userMessage.length > 0 && (
              <div
                data-user-bubble=""
                className="min-w-0 rounded-canvas bg-bubble px-3.5 py-2 text-[0.90625rem] leading-[1.5] text-fg whitespace-pre-wrap break-words"
              >
                {renderEntityText(turn.userMessage, turn.id, USER_TEXT)}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="py-1.5">
          <WorkProgress turn={turn} />
        </div>

        {turn.approvals.map((approval) => (
          <ApprovalCard
            key={approval.id}
            approval={approval}
            onRespond={(input) => onRespondApproval(turn.threadId, approval.id, input)}
          />
        ))}

        <ImageGalleryProvider markdown={turn.assistantMessage} attachments={sentImages}>
          {turn.assistantMessage.trim().length > 0 && (
            <div>
              <MarkdownView content={turn.assistantMessage} streaming={streaming} />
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

        {afterContent}
      </div>
    </article>
  );
});
