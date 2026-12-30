import { Image as ImageIcon } from "@mynaui/icons-react";
import type { ThreadAttachment } from "@scuttle/contracts";
import { useState } from "react";
import { formatByteSize } from "@/components/home/composerEmbeds.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils.ts";
import { displayImageSrc } from "./displayImageSrc.ts";
import { ImageGalleryLightbox } from "./ImageGalleryLightbox.tsx";
import { uploadedToImage } from "./markdownImages.ts";
import { useAttachmentSrc } from "./useAttachmentSrc.ts";

type ImageAttachment = ThreadAttachment & { readonly id: string };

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
  readonly onPreview: (opener: HTMLElement) => void;
}) {
  const [failed, setFailed] = useState(false);

  return (
    <button
      type="button"
      tabIndex={0}
      onClick={(event) => onPreview(event.currentTarget)}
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
          src={displayImageSrc(src, "thumbnail")}
          alt={attachment.name}
          loading="lazy"
          decoding="async"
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

/** One lightbox that pages through `attachments`, opened at an index from any control. */
export function useImageLightbox(attachments: ReadonlyArray<ImageAttachment>) {
  const [preview, setPreview] = useState<{ readonly index: number | null } | null>(null);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();

  const open = (index: number, opener: HTMLElement) => {
    rememberOpener(opener);
    setPreview({ index });
  };

  const lightbox = preview !== null && (
    <ImageGalleryLightbox
      images={attachments.map(uploadedToImage)}
      index={preview.index}
      onIndexChange={(index) => setPreview({ index })}
      onClose={() => setPreview({ index: null })}
      returnFocus={returnFocus}
    />
  );

  return { open, lightbox };
}

/** Thumbnails of uploaded images, with one lightbox that pages through them. */
export function ImageAttachmentList({
  attachments,
  className,
}: {
  readonly attachments: ReadonlyArray<ImageAttachment>;
  readonly className?: string;
}) {
  const srcFor = useAttachmentSrc(attachments.length > 0);
  const { open, lightbox } = useImageLightbox(attachments);

  return (
    <>
      <div className={cn("flex flex-wrap gap-2", className)}>
        {attachments.map((attachment, index) => (
          <ImageThumbnail
            key={attachment.id}
            attachment={attachment}
            src={srcFor(attachment.id)}
            onPreview={(opener) => open(index, opener)}
          />
        ))}
      </div>
      {lightbox}
    </>
  );
}
