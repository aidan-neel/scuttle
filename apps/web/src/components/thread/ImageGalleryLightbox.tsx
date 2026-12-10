import { Dialog } from "@base-ui/react/dialog";
import {
  Check as CheckIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Copy as CopyIcon,
  Download as DownloadIcon,
  ExternalLink as ExternalLinkIcon,
  Image as ImageIcon,
  Link as LinkIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  copyImageLink,
  copyImageToClipboard,
  copyableImageLink,
  externalImageUrl,
  openImageExternally,
  saveImage,
} from "@/lib/imageActions.ts";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { type GalleryImage, imageKey } from "./markdownImages.ts";
import { useImageSrc } from "./useImageSrc.ts";

type ActionStatus = { readonly key: string } & (
  | { readonly kind: "saving" }
  | { readonly kind: "saved"; readonly path: string }
  | { readonly kind: "copying" }
  | { readonly kind: "copied" }
  | { readonly kind: "copyingLink" }
  | { readonly kind: "linkCopied" }
  | { readonly kind: "failed"; readonly action: "save" | "copy" | "link"; readonly message: string }
);

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

export function ImageGalleryLightbox({
  images,
  index,
  onIndexChange,
  onClose,
  returnFocus,
  threadId = null,
}: {
  readonly images: ReadonlyArray<GalleryImage>;
  /** The open image, or null while closed. */
  readonly index: number | null;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly returnFocus: OpenerReturnFocus;
  readonly threadId?: string | null;
}) {
  // Keeps the last image on screen while the dialog animates out.
  const [lastIndex, setLastIndex] = useState(0);
  if (index !== null && index !== lastIndex) setLastIndex(index);
  const shown = index ?? lastIndex;
  const open = index !== null;
  const multiple = images.length > 1;
  const image = images[shown];
  const loaded = useImageSrc(image?.source, threadId);
  const src = loaded.kind === "ready" ? loaded.src : undefined;
  const [actionStatus, setActionStatus] = useState<ActionStatus | null>(null);
  if (!open && actionStatus !== null) setActionStatus(null);
  const shownStatus =
    image !== undefined && actionStatus?.key === imageKey(image) ? actionStatus : null;
  const link = image === undefined ? null : copyableImageLink(image, src);
  const externalUrl = image === undefined ? null : externalImageUrl(image);
  const linkLabel = image?.source.kind === "local" ? "Copy image path" : "Copy image link";
  const linkCopiedLabel = image?.source.kind === "local" ? "Path copied" : "Link copied";

  const download = async (target: GalleryImage, from: string) => {
    const key = imageKey(target);
    if (actionStatus?.key === key && actionStatus.kind === "saving") return;

    setActionStatus({ key, kind: "saving" });
    try {
      const result = await saveImage(from, target.name);
      setActionStatus(result.kind === "saved" ? { key, kind: "saved", path: result.path } : null);
    } catch (error) {
      setActionStatus({
        key,
        kind: "failed",
        action: "save",
        message: errorMessage(error, "The image could not be saved."),
      });
    }
  };

  const copy = async (target: GalleryImage, from: string) => {
    const key = imageKey(target);
    if (actionStatus?.key === key && actionStatus.kind === "copying") return;

    setActionStatus({ key, kind: "copying" });
    try {
      await copyImageToClipboard(from);
      setActionStatus({ key, kind: "copied" });
    } catch (error) {
      setActionStatus({
        key,
        kind: "failed",
        action: "copy",
        message: errorMessage(error, "The image could not be copied."),
      });
    }
  };

  const copyLink = async (target: GalleryImage, from: string | undefined) => {
    const key = imageKey(target);
    if (actionStatus?.key === key && actionStatus.kind === "copyingLink") return;

    setActionStatus({ key, kind: "copyingLink" });
    try {
      await copyImageLink(target, from);
      setActionStatus({ key, kind: "linkCopied" });
    } catch (error) {
      setActionStatus({
        key,
        kind: "failed",
        action: "link",
        message: errorMessage(error, "The link could not be copied."),
      });
    }
  };

  const step = (delta: number) => onIndexChange((shown + delta + images.length) % images.length);

  useEffect(() => {
    if (!open || !multiple) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    };
    // Base UI dialogs stop arrow keys from bubbling past the popup.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, multiple, step]);

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="inset-y-0 my-auto h-fit max-h-[calc(100dvh-2rem)] w-[min(72rem,calc(100vw-2rem))]"
    >
      {image && (
        <div data-image-lightbox="" className="flex min-h-0 flex-auto flex-col">
          <header className="flex h-11 shrink-0 items-center gap-2 border-b border-dialog-line pr-1.5 pl-4">
            <Icon icon={ImageIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
            <Dialog.Title className="min-w-0 truncate text-label font-medium text-fg">
              {image.alt || image.name}
            </Dialog.Title>
            {image.meta !== undefined && (
              <Dialog.Description className="min-w-0 truncate text-meta text-fg-muted tabular-nums">
                {image.meta}
              </Dialog.Description>
            )}
            {multiple && (
              <span
                data-image-counter=""
                aria-live="polite"
                className="shrink-0 text-meta text-fg-muted tabular-nums"
              >
                {shown + 1} / {images.length}
              </span>
            )}
            <span className="flex-1" />
            {shownStatus?.kind === "saved" && (
              <span
                role="status"
                title={shownStatus.path}
                className="shrink-0 text-meta text-fg-muted"
              >
                Saved to Downloads
              </span>
            )}
            {shownStatus?.kind === "copied" && (
              <span role="status" className="shrink-0 text-meta text-fg-muted">
                Copied
              </span>
            )}
            {shownStatus?.kind === "linkCopied" && (
              <span role="status" className="shrink-0 text-meta text-fg-muted">
                {linkCopiedLabel}
              </span>
            )}
            {shownStatus?.kind === "failed" && (
              <span
                role="status"
                title={shownStatus.message}
                className="min-w-0 truncate text-meta text-fg-muted"
              >
                {shownStatus.action === "save"
                  ? `Couldn't save: ${shownStatus.message}`
                  : shownStatus.action === "copy"
                    ? `Couldn't copy: ${shownStatus.message}`
                    : `Couldn't copy link: ${shownStatus.message}`}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Download image"
              title="Save image"
              disabled={src === undefined}
              aria-busy={shownStatus?.kind === "saving" || undefined}
              onClick={() => {
                if (src !== undefined) void download(image, src);
              }}
            >
              <Icon icon={DownloadIcon} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Copy image"
              title={shownStatus?.kind === "copied" ? "Copied" : "Copy image"}
              disabled={src === undefined}
              aria-busy={shownStatus?.kind === "copying" || undefined}
              onClick={() => {
                if (src !== undefined) void copy(image, src);
              }}
            >
              <Icon icon={shownStatus?.kind === "copied" ? CheckIcon : CopyIcon} />
            </Button>
            {link !== null && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={linkLabel}
                title={shownStatus?.kind === "linkCopied" ? linkCopiedLabel : linkLabel}
                aria-busy={shownStatus?.kind === "copyingLink" || undefined}
                onClick={() => void copyLink(image, src)}
              >
                <Icon icon={shownStatus?.kind === "linkCopied" ? CheckIcon : LinkIcon} />
              </Button>
            )}
            {externalUrl !== null && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Open image in browser"
                title="Open image in browser"
                onClick={() => openImageExternally(image)}
              >
                <Icon icon={ExternalLinkIcon} />
              </Button>
            )}
            <Dialog.Close
              aria-label="Close preview"
              render={<Button type="button" variant="ghost" size="icon" />}
            >
              <Icon icon={XIcon} />
            </Dialog.Close>
          </header>
          <div className="relative flex min-h-0 flex-auto items-center justify-center overflow-hidden bg-black/20 p-4">
            {src === undefined ? (
              <span className="h-[min(50dvh,24rem)]" />
            ) : (
              <img
                key={imageKey(image)}
                src={src}
                alt={image.alt || image.name}
                referrerPolicy="no-referrer"
                className="max-h-[calc(100dvh-8rem)] max-w-full rounded-row object-contain"
              />
            )}
            {multiple && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label="Previous image"
                  onClick={() => step(-1)}
                  className="absolute top-1/2 left-3 -translate-y-1/2"
                >
                  <Icon icon={ChevronLeftIcon} />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label="Next image"
                  onClick={() => step(1)}
                  className="absolute top-1/2 right-3 -translate-y-1/2"
                >
                  <Icon icon={ChevronRightIcon} />
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </DialogShell>
  );
}
