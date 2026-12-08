import { Image as ImageIcon } from "@mynaui/icons-react";
import type { AssistantAttachment } from "@scuttle/contracts";
import { createContext, type ReactNode, useContext, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils";
import { ImageGalleryLightbox } from "./ImageGalleryLightbox.tsx";
import {
  attachmentToImage,
  collectGalleryImages,
  type GalleryImage,
  imageGridColumns,
  imageKey,
} from "./markdownImages.ts";
import { mayShowLocalImage, useImageSrc } from "./useImageSrc.ts";

interface Gallery {
  readonly openImage: (image: GalleryImage, opener: HTMLElement) => void;
  readonly threadId: string | null;
}

const GalleryContext = createContext<Gallery | null>(null);

const NO_ATTACHMENTS: ReadonlyArray<AssistantAttachment> = [];

/** Gives every image below it one lightbox that pages through the whole message. */
export function ImageGalleryProvider({
  markdown,
  attachments = NO_ATTACHMENTS,
  threadId = null,
  children,
}: {
  readonly markdown: string;
  readonly attachments?: ReadonlyArray<AssistantAttachment>;
  readonly threadId?: string | null;
  readonly children: ReactNode;
}) {
  const [gallery, setGallery] = useState<ReadonlyArray<GalleryImage>>([]);
  const [index, setIndex] = useState<number | null>(null);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();

  const openImage: Gallery["openImage"] = (image, opener) => {
    rememberOpener(opener);
    const images = collectGalleryImages(markdown, attachments).filter(
      ({ source }) => source.kind !== "local" || mayShowLocalImage(threadId, source.path),
    );
    const position = images.findIndex((candidate) => imageKey(candidate) === imageKey(image));
    setGallery(position === -1 ? [image] : images);
    setIndex(Math.max(0, position));
  };

  return (
    <GalleryContext.Provider value={{ openImage, threadId }}>
      {children}
      {gallery.length > 0 && (
        <ImageGalleryLightbox
          images={gallery}
          threadId={threadId}
          index={index}
          onIndexChange={setIndex}
          onClose={() => setIndex(null)}
          returnFocus={returnFocus}
        />
      )}
    </GalleryContext.Provider>
  );
}

/** Uses the surrounding gallery, or starts one for a standalone Markdown view. */
export function MarkdownGalleryScope({
  markdown,
  children,
}: {
  readonly markdown: string;
  readonly children: ReactNode;
}) {
  const inherited = useContext(GalleryContext);
  return inherited === null ? (
    <ImageGalleryProvider markdown={markdown}>{children}</ImageGalleryProvider>
  ) : (
    children
  );
}

function ImageFallback({ image }: { readonly image: GalleryImage }) {
  return (
    <span
      data-image-fallback=""
      title="This image could not be shown"
      className="inline-flex max-w-full items-center gap-1.5 rounded-chip border border-edge/60 bg-panel px-2.5 py-1.5 align-middle font-sans text-meta text-fg-secondary"
    >
      <Icon icon={ImageIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="truncate">{image.name}</span>
    </span>
  );
}

// Markup stays phrasing content (button, span, img) because cards also render inside paragraphs.
function ImageCard({
  image,
  variant,
}: {
  readonly image: GalleryImage;
  readonly variant: "single" | "tile";
}) {
  const gallery = useContext(GalleryContext);
  const loaded = useImageSrc(image.source, gallery?.threadId ?? null);
  const src = loaded.kind === "ready" ? loaded.src : undefined;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const tile = variant === "tile";

  if (loaded.kind === "unavailable" || (src !== undefined && src === failedSrc)) {
    return tile ? (
      <span className="flex min-h-24 items-center justify-center rounded-card border border-edge/70 bg-chrome/60 p-2">
        <ImageFallback image={image} />
      </span>
    ) : (
      <ImageFallback image={image} />
    );
  }

  return (
    <button
      type="button"
      tabIndex={0}
      data-image-card={variant}
      aria-label={`View ${image.name}`}
      onClick={(event) => gallery?.openImage(image, event.currentTarget)}
      className={cn(
        "cursor-zoom-in overflow-hidden rounded-card border border-edge/70 bg-chrome/60 text-left align-top transition-[border-color] duration-(--dur-hover) hover:border-edge-strong focus-visible:shadow-focus focus-visible:outline-none",
        tile ? "flex min-w-0 flex-col" : "block w-fit max-w-full",
      )}
    >
      {src === undefined ? (
        <span className={cn("block", tile ? "aspect-[16/10] w-full" : "h-40 w-64 max-w-full")} />
      ) : (
        <img
          src={src}
          alt={image.alt || image.name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
          className={
            tile
              ? "block aspect-[16/10] w-full object-cover"
              : "mx-auto block max-h-[26rem] max-w-full object-contain"
          }
        />
      )}
      {image.alt.length > 0 && (
        <span
          data-image-caption=""
          className={cn(
            "block border-t border-edge/60 font-sans text-meta text-fg-muted",
            tile ? "truncate px-2.5 py-1.5" : "w-0 min-w-full px-3 py-1.5",
          )}
        >
          {image.alt}
        </span>
      )}
    </button>
  );
}

export function MarkdownImages({ images }: { readonly images: ReadonlyArray<GalleryImage> }) {
  const [first] = images;
  if (first === undefined) return null;
  if (images.length === 1) {
    return (
      <div className="my-4 first:mt-0 last:mb-0">
        <ImageCard image={first} variant="single" />
      </div>
    );
  }
  return (
    <div
      data-image-grid={images.length}
      className={cn("my-4 grid gap-2 first:mt-0 last:mb-0", imageGridColumns(images.length))}
    >
      {images.map((image, idx) => (
        <ImageCard key={`${idx}-${imageKey(image)}`} image={image} variant="tile" />
      ))}
    </div>
  );
}

export function InlineMarkdownImage({
  image,
  linked,
}: {
  readonly image: GalleryImage;
  readonly linked: boolean;
}) {
  const loaded = useImageSrc(image.source, useContext(GalleryContext)?.threadId ?? null);
  if (!linked) return <ImageCard image={image} variant="single" />;
  return loaded.kind !== "ready" ? (
    <ImageFallback image={image} />
  ) : (
    <img
      src={loaded.src}
      alt={image.alt || image.name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="inline-block max-h-[26rem] max-w-full rounded-card object-contain"
    />
  );
}

export function AttachmentGallery({
  attachments,
}: {
  readonly attachments: ReadonlyArray<AssistantAttachment>;
}) {
  return <MarkdownImages images={attachments.map(attachmentToImage)} />;
}
