import { Dialog } from "@base-ui/react/dialog";
import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Download as DownloadIcon,
  Image as ImageIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { useEffect, useState } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { saveBlob } from "@/lib/saveBlob.ts";
import { type GalleryImage, imageKey } from "./markdownImages.ts";
import { useAttachmentSrc } from "./useAttachmentSrc.ts";

type SaveStatus = { readonly key: string } & (
  | { readonly kind: "saving" }
  | { readonly kind: "saved"; readonly path: string }
  | { readonly kind: "failed"; readonly message: string }
);

// A cached <img> response carries no CORS headers, so the desktop window must refetch it.
const fetchImage = async (src: string): Promise<Blob | null> => {
  try {
    const response = await fetch(src, { cache: "no-store" });

    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
};

export function ImageGalleryLightbox({
  images,
  index,
  onIndexChange,
  onClose,
  returnFocus,
}: {
  readonly images: ReadonlyArray<GalleryImage>;
  /** The open image, or null while closed. */
  readonly index: number | null;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
  readonly returnFocus: OpenerReturnFocus;
}) {
  // Keeps the last image on screen while the dialog animates out.
  const [lastIndex, setLastIndex] = useState(0);
  if (index !== null && index !== lastIndex) setLastIndex(index);
  const shown = index ?? lastIndex;
  const open = index !== null;
  const multiple = images.length > 1;
  const image = images[shown];
  const attachmentSrc = useAttachmentSrc(image?.source.kind === "attachment");
  const [saveStatus, setSaveStatus] = useState<SaveStatus | null>(null);
  if (!open && saveStatus !== null) setSaveStatus(null);
  const shownStatus =
    image !== undefined && saveStatus?.key === imageKey(image) ? saveStatus : null;

  const download = async (target: GalleryImage, from: string) => {
    const key = imageKey(target);
    if (saveStatus?.key === key && saveStatus.kind === "saving") return;

    setSaveStatus({ key, kind: "saving" });
    const blob = await fetchImage(from);
    if (blob === null) {
      setSaveStatus(null);
      openExternalUrl(new URL(from, window.location.href).href);
      return;
    }

    try {
      const result = await saveBlob(blob, target.name);
      setSaveStatus(result.kind === "saved" ? { key, kind: "saved", path: result.path } : null);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The image could not be saved.";
      setSaveStatus({ key, kind: "failed", message });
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

  const src =
    image?.source.kind === "attachment"
      ? attachmentSrc(image.source.id)
      : image?.source.kind === "remote"
        ? image.source.url
        : undefined;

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
            {shownStatus?.kind === "failed" && (
              <span
                role="status"
                title={shownStatus.message}
                className="min-w-0 truncate text-meta text-fg-muted"
              >
                Couldn't save: {shownStatus.message}
              </span>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Download image"
              disabled={src === undefined}
              onClick={() => {
                if (src !== undefined) void download(image, src);
              }}
            >
              <Icon icon={DownloadIcon} />
            </Button>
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
