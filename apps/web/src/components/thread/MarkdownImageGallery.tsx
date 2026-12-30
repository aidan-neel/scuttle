import {
  Check as CheckIcon,
  Copy as CopyIcon,
  Download as DownloadIcon,
  Image as ImageIcon,
} from "@mynaui/icons-react";
import type { AssistantAttachment } from "@scuttle/contracts";
import { createContext, type ReactNode, useContext, useState } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { copyImageToClipboard, saveImage } from "@/lib/imageActions.ts";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils";
import { previewImageSrc } from "./displayImageSrc.ts";
import { ImageGalleryLightbox } from "./ImageGalleryLightbox.tsx";
import {
  attachmentToImage,
  collectGalleryImages,
  type GalleryImage,
  imageGridColumns,
  imageKey,
} from "./markdownImages.ts";
import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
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
  const target = useWorkspaceTarget();
  const [gallery, setGallery] = useState<ReadonlyArray<GalleryImage>>([]);
  const [index, setIndex] = useState<number | null>(null);
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();

  const openImage: Gallery["openImage"] = (image, opener) => {
    rememberOpener(opener);
    const images = collectGalleryImages(markdown, attachments).filter(
      ({ source }) => source.kind !== "local" || mayShowLocalImage(threadId, source.path, target),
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
      <span className="wrap-anywhere">
        {image.alt && image.alt !== image.name ? `${image.alt} (${image.name})` : image.name}
      </span>
    </span>
  );
}

type CardAction =
  | {
      readonly src: string;
      readonly action: "copy" | "save";
      readonly kind: "done";
      readonly message: string;
    }
  | {
      readonly src: string;
      readonly action: "copy" | "save";
      readonly kind: "failed";
      readonly message: string;
    };

// Markup stays phrasing content (button, span, img) because cards also render inside paragraphs.
// The wrapper is a relative span so quick actions are siblings of the preview button, never nested inside it.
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
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [action, setAction] = useState<CardAction | null>(null);
  const tile = variant === "tile";

  if (loaded.kind === "unavailable" || (src !== undefined && src === failedSrc)) {
    return tile ? (
      <span className="flex min-h-24 min-w-0 items-center justify-center rounded-card border border-edge/70 bg-chrome/60 p-2">
        <ImageFallback image={image} />
      </span>
    ) : (
      <ImageFallback image={image} />
    );
  }

  const imageLoading = src !== undefined && loadedSrc !== src;
  const shownAction = action?.src === src ? action : null;

  const copy = async () => {
    if (src === undefined) return;
    try {
      await copyImageToClipboard(src);
      setAction({ src, action: "copy", kind: "done", message: "Copied" });
    } catch (error) {
      setAction({
        src,
        action: "copy",
        kind: "failed",
        message: error instanceof Error ? error.message : "The image could not be copied.",
      });
    }
  };

  const save = async () => {
    if (src === undefined) return;
    try {
      const result = await saveImage(src, image.name);
      setAction({
        src,
        action: "save",
        kind: "done",
        message: result.kind === "opened-externally" ? "Opened in browser" : "Saved",
      });
    } catch (error) {
      setAction({
        src,
        action: "save",
        kind: "failed",
        message: error instanceof Error ? error.message : "The image could not be saved.",
      });
    }
  };

  return (
    <span
      data-image-card-wrap={variant}
      className={cn(
        "group/image relative align-top",
        tile ? "block min-w-0" : "inline-block max-w-full",
        // A percentage minimum inside the shrink-wrapped card cannot size its wrapper.
        !tile && image.alt.length > 0 && "min-w-[min(16rem,100%)]",
      )}
    >
      <button
        type="button"
        tabIndex={0}
        data-image-card={variant}
        aria-label={`View ${image.name}`}
        onClick={(event) => gallery?.openImage(image, event.currentTarget)}
        className={cn(
          "cursor-zoom-in overflow-hidden rounded-card border border-edge/70 bg-chrome/60 text-left align-top transition-[border-color] duration-(--dur-hover) hover:border-edge-strong focus-visible:shadow-focus focus-visible:outline-none",
          tile ? "flex w-full min-w-0 flex-col" : "block w-full",
        )}
      >
        {src === undefined ? (
          <span className={cn("block", tile ? "aspect-[16/10] w-full" : "h-40 w-64 max-w-full")} />
        ) : (
          <img
            src={previewImageSrc(image.source, src, variant)}
            alt={image.alt || image.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setLoadedSrc(src)}
            onError={() => setFailedSrc(src)}
            data-image-loading={imageLoading && !tile ? "" : undefined}
            className={
              tile
                ? "block aspect-[16/10] w-full object-cover"
                : cn(
                    "mx-auto block max-h-[26rem] max-w-full object-contain",
                    imageLoading && "h-40 w-64",
                  )
            }
          />
        )}
        {image.alt.length > 0 && (
          <span
            data-image-caption=""
            title={tile ? image.alt : undefined}
            className={cn(
              "block border-t border-edge/60 font-sans text-meta text-fg-muted",
              tile ? "px-2.5 py-1.5" : "w-0 min-w-full px-3 py-1.5",
            )}
          >
            {tile ? <span className="line-clamp-2 wrap-anywhere">{image.alt}</span> : image.alt}
          </span>
        )}
      </button>
      {src !== undefined && (
        <span
          data-image-actions=""
          className="absolute top-2 right-2 flex gap-1 opacity-0 transition-opacity duration-(--dur-hover) group-focus-within/image:opacity-100 group-hover/image:opacity-100"
        >
          <button
            type="button"
            tabIndex={0}
            aria-label="Copy image"
            title={shownAction?.action === "copy" ? shownAction.message : "Copy image"}
            onClick={() => void copy()}
            className={buttonClass("secondary", "icon-sm")}
          >
            <Icon
              icon={
                shownAction?.action === "copy" && shownAction.kind === "done" ? CheckIcon : CopyIcon
              }
            />
          </button>
          <button
            type="button"
            tabIndex={0}
            aria-label="Save image"
            title={shownAction?.action === "save" ? shownAction.message : "Save image"}
            onClick={() => void save()}
            className={buttonClass("secondary", "icon-sm")}
          >
            <Icon
              icon={
                shownAction?.action === "save" && shownAction.kind === "done"
                  ? CheckIcon
                  : DownloadIcon
              }
            />
          </button>
        </span>
      )}
    </span>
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
      src={previewImageSrc(image.source, loaded.src, "single")}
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
