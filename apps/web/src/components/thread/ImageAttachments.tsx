import { Dialog } from "@base-ui/react/dialog";
import { Image as ImageIcon, X as XIcon } from "@mynaui/icons-react";
import type { ThreadAttachment } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import {
  attachmentUrl,
  formatByteSize,
  getCachedAttachmentBaseUrl,
  resolveAttachmentBaseUrl,
} from "@/components/home/composerEmbeds.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { cn } from "@/lib/utils.ts";

export type ImageAttachment = ThreadAttachment & { readonly id: string };

export const isImageAttachment = (att: ThreadAttachment): att is ImageAttachment =>
  typeof att.id === "string" &&
  att.id.length > 0 &&
  (att.kind === "image" || att.mimeType?.startsWith("image/") === true);

function ImageThumbnail({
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

export function ImageAttachmentLightbox({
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

export function ImageAttachmentList({
  attachments,
  onPreview,
  className,
}: {
  readonly attachments: ReadonlyArray<ImageAttachment>;
  readonly onPreview: (attachment: ImageAttachment, src: string | undefined) => void;
  readonly className?: string;
}) {
  const isDesktop = getDesktopBridge() !== null;
  const [desktopBaseUrl, setDesktopBaseUrl] = useState<string | undefined>(
    getCachedAttachmentBaseUrl,
  );
  const needsDesktopUrl = isDesktop && desktopBaseUrl === undefined;

  useEffect(() => {
    if (!needsDesktopUrl) return;
    let active = true;
    void resolveAttachmentBaseUrl().then((url) => {
      if (active && url !== undefined) setDesktopBaseUrl(url);
    });
    return () => {
      active = false;
    };
  }, [needsDesktopUrl]);

  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      {attachments.map((attachment) => {
        const src = needsDesktopUrl ? undefined : attachmentUrl(attachment.id, desktopBaseUrl);
        return (
          <ImageThumbnail
            key={attachment.id}
            attachment={attachment}
            src={src}
            onPreview={() => onPreview(attachment, src)}
          />
        );
      })}
    </div>
  );
}
