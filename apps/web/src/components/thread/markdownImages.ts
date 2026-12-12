import type { AssistantAttachment, ThreadAttachment } from "@scuttle/contracts";
import {
  imageAltText,
  type MarkdownTokenNode,
  visitMarkdownImages,
} from "@scuttle/shared/markdownTokens";
import type { Token } from "marked";
import { formatByteSize } from "@/components/home/composerEmbeds.ts";
import { lexMarkdown } from "./markdownLex.ts";

const ATTACHMENT_PATH =
  /^\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const WINDOWS_PATH = /^[a-z]:[\\/]/i;

export type ImageSource =
  | { readonly kind: "attachment"; readonly id: string }
  | { readonly kind: "remote"; readonly url: string }
  | { readonly kind: "local"; readonly path: string }
  | { readonly kind: "blocked"; readonly href: string };

export interface GalleryImage {
  readonly source: ImageSource;
  readonly alt: string;
  readonly name: string;
  readonly meta?: string | undefined;
}

export type MarkdownPart =
  | { readonly kind: "token"; readonly token: Token; readonly index: number }
  | { readonly kind: "images"; readonly images: ReadonlyArray<GalleryImage> };

const isLocalImagePath = (href: string): boolean => {
  const url = WINDOWS_PATH.test(href) ? null : URL.parse(href);
  if (url !== null) return url.protocol === "file:" && IMAGE_EXTENSION.test(url.pathname);
  return !href.startsWith("//") && !href.startsWith("/api/") && IMAGE_EXTENSION.test(href);
};

/** Local paths are served by the thread's local-image route, which confines them server-side. */
export const resolveImageSource = (href: string): ImageSource => {
  const id = ATTACHMENT_PATH.exec(href)?.[1];
  if (id !== undefined) return { kind: "attachment", id: id.toLowerCase() };
  const url = URL.parse(href);
  if (url !== null && (url.protocol === "https:" || url.protocol === "http:")) {
    return { kind: "remote", url: url.href };
  }
  return isLocalImagePath(href) ? { kind: "local", path: href } : { kind: "blocked", href };
};

export const imageKey = (image: GalleryImage): string => {
  switch (image.source.kind) {
    case "attachment":
      return image.source.id;
    case "remote":
      return image.source.url;
    case "local":
      return `local:${image.source.path}`;
    case "blocked":
      return image.source.href;
  }
};

const fileNameOf = (href: string): string => {
  const base =
    href
      .split(/[?#]/)[0]
      ?.split(/[/\\]/)
      .findLast((part) => part.length > 0) ?? "";
  try {
    return decodeURIComponent(base);
  } catch {
    return base;
  }
};

export const toGalleryImage = (token: MarkdownTokenNode): GalleryImage => {
  const href = token.href ?? "";
  const alt = imageAltText(token);
  return { source: resolveImageSource(href), alt, name: alt || fileNameOf(href) || "image" };
};

export const attachmentToImage = (attachment: AssistantAttachment): GalleryImage => ({
  source: { kind: "attachment", id: attachment.id.toLowerCase() },
  alt: attachment.caption ?? "",
  name: attachment.name,
});

export const uploadedToImage = (
  attachment: ThreadAttachment & { readonly id: string },
): GalleryImage => {
  const meta = [
    attachment.mimeType,
    attachment.sizeBytes === undefined ? undefined : formatByteSize(attachment.sizeBytes),
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    source: { kind: "attachment", id: attachment.id.toLowerCase() },
    alt: "",
    name: attachment.name,
    meta: meta || undefined,
  };
};

export const imageGridColumns = (count: number): string =>
  count === 2 || count === 4 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3";

const isBlank = (token: MarkdownTokenNode): boolean =>
  token.type === "br" || (token.type === "text" && token.raw.trim().length === 0);

const trimBlank = (tokens: ReadonlyArray<Token>): ReadonlyArray<Token> => {
  const start = tokens.findIndex((token) => !isBlank(token));
  if (start === -1) return [];
  return tokens.slice(start, tokens.findLastIndex((token) => !isBlank(token)) + 1);
};

type InlineRun =
  | { readonly kind: "inline"; readonly tokens: ReadonlyArray<Token> }
  | { readonly kind: "images"; readonly images: ReadonlyArray<GalleryImage> };

const splitImageRuns = (tokens: ReadonlyArray<Token>): ReadonlyArray<InlineRun> => {
  const runs: InlineRun[] = [];
  let inline: Token[] = [];
  let images: GalleryImage[] = [];
  const flushInline = () => {
    const trimmed = trimBlank(inline);
    if (trimmed.length > 0) runs.push({ kind: "inline", tokens: trimmed });
    inline = [];
  };
  const flushImages = () => {
    if (images.length > 0) runs.push({ kind: "images", images });
    images = [];
  };
  for (const token of tokens) {
    if (token.type === "image") {
      flushInline();
      images.push(toGalleryImage(token));
    } else if (images.length === 0) {
      inline.push(token);
    } else if (!isBlank(token)) {
      flushImages();
      inline.push(token);
    }
  }
  flushInline();
  flushImages();
  return runs;
};

const imageRunsOf = (token: Token): ReadonlyArray<InlineRun> | null => {
  if (token.type !== "paragraph" && token.type !== "text") return null;
  const tokens = "tokens" in token ? token.tokens : undefined;
  return tokens?.some((child) => child.type === "image") ? splitImageRuns(tokens) : null;
};

/** Splits images out of their paragraphs and joins neighbours so each run renders as one gallery. */
export const groupImageBlocks = (tokens: ReadonlyArray<Token>): ReadonlyArray<MarkdownPart> => {
  const parts: MarkdownPart[] = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type === "space") continue;
    const runs = imageRunsOf(token);
    if (runs === null) {
      parts.push({ kind: "token", token, index });
      continue;
    }
    for (const run of runs) {
      const previous = parts.at(-1);
      if (run.kind === "inline") {
        parts.push({ kind: "token", token: { ...token, tokens: [...run.tokens] }, index });
      } else if (previous?.kind === "images") {
        parts[parts.length - 1] = {
          kind: "images",
          images: [...previous.images, ...run.images],
        };
      } else {
        parts.push(run);
      }
    }
  }
  return parts;
};

const markdownImages = (markdown: string): ReadonlyArray<GalleryImage> => {
  if (!markdown.includes("![")) return [];
  const images: GalleryImage[] = [];
  visitMarkdownImages(lexMarkdown(markdown), (token) => {
    if (token.type === "image") images.push(toGalleryImage(token));
  });
  return images;
};

const ATTACHMENT_URL = /\/api\/attachments\//i;
const ATTACHMENT_IMAGE =
  /!\[(?:\\.|[^\]\\\n])*\]\(\s*<?\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;

/** The attachment ids `markdown` shows inline. A reply still streaming is matched, not lexed. */
const embeddedIds = (markdown: string, streaming: boolean): ReadonlySet<string> => {
  if (!ATTACHMENT_URL.test(markdown)) return new Set();
  if (streaming) {
    return new Set(
      Array.from(markdown.matchAll(ATTACHMENT_IMAGE), (m) => (m[1] ?? "").toLowerCase()),
    );
  }
  return new Set(markdownImages(markdown).map(imageKey));
};

/**
 * Attachments the message does not already show inline, each listed once. While `streaming`, a
 * pattern stands in for the lexer, so a reply growing every frame is not lexed whole every frame.
 */
export const unembeddedAttachments = (
  markdown: string,
  attachments: ReadonlyArray<AssistantAttachment>,
  streaming = false,
): ReadonlyArray<AssistantAttachment> => {
  if (attachments.length === 0) return attachments;
  const shown = new Set(embeddedIds(markdown, streaming));
  return attachments.filter((attachment) => {
    const id = attachment.id.toLowerCase();
    if (shown.has(id)) return false;
    shown.add(id);
    return true;
  });
};

/** Every viewable image of a message in reading order, each listed once. */
export const collectGalleryImages = (
  markdown: string,
  attachments: ReadonlyArray<AssistantAttachment>,
): ReadonlyArray<GalleryImage> => {
  const seen = new Set<string>();
  return [...markdownImages(markdown), ...attachments.map(attachmentToImage)].filter((image) => {
    const key = imageKey(image);
    if (image.source.kind === "blocked" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
