import type { UploadedAttachment } from "@scuttle/contracts";
import {
  formatMarkdownImage,
  imageAltText,
  type MarkdownTokenNode,
  visitMarkdownImages,
} from "@scuttle/shared/markdownTokens";
import * as Effect from "effect/Effect";
import { marked } from "marked";
import type { AttachmentServiceError, SaveUploadInput } from "./AttachmentService.ts";
import { readLocalImage } from "./localImage.ts";
import { realRoots, resolveLocalImagePath } from "./localImagePaths.ts";

const MAX_INGESTED_IMAGES = 24;

export interface AssistantImageIngestInput {
  readonly markdown: string;
  readonly cwd: string;
  /** Directories whose images may be published; symlinks are resolved before comparing. */
  readonly roots: ReadonlyArray<string>;
  readonly findStored?: (image: SaveUploadInput) => string | undefined;
}

interface AssistantImageIngestResult {
  readonly markdown: string;
  readonly replacements: ReadonlyMap<string, string>;
}

export type IngestAssistantImages = (
  input: AssistantImageIngestInput,
) => Promise<AssistantImageIngestResult>;

const lex = (markdown: string): ReadonlyArray<MarkdownTokenNode> =>
  marked.lexer(markdown, { gfm: true, breaks: true });

export const rewriteImageTargets = (
  source: string,
  replacements: ReadonlyMap<string, string>,
): string => {
  if (replacements.size === 0 || !source.includes("![")) return source;
  // marked reports raw text with LF endings, so positions are searched in the same form.
  const markdown = source.replace(/\r\n?/g, "\n");
  let rewritten = "";
  let cursor = 0;
  visitMarkdownImages(lex(markdown), (token) => {
    const start = markdown.indexOf(token.raw, cursor);
    if (start === -1) return;
    const end = start + token.raw.length;
    const url = token.type === "image" ? replacements.get(token.href ?? "") : undefined;
    rewritten +=
      url === undefined
        ? markdown.slice(cursor, end)
        : markdown.slice(cursor, start) +
          formatMarkdownImage(imageAltText(token), url, token.title);
    cursor = end;
  });
  return rewritten + markdown.slice(cursor);
};

/** Stores the local images a reply embeds and points its Markdown at the stored copies. */
export const ingestAssistantImages = Effect.fn("AssistantImageIngest.ingest")(function* (
  input: AssistantImageIngestInput,
  saveUpload: (image: SaveUploadInput) => Effect.Effect<UploadedAttachment, AttachmentServiceError>,
) {
  if (!input.markdown.includes("![")) {
    return { markdown: input.markdown, replacements: new Map<string, string>() };
  }
  const roots = realRoots(input.roots);
  const targets = new Set<string>();
  visitMarkdownImages(lex(input.markdown), (token) => {
    if (token.type === "image" && token.href) targets.add(token.href);
  });

  const urlByPath = new Map<string, string>();
  const replacements = new Map<string, string>();
  for (const target of targets) {
    const path = resolveLocalImagePath(target, input.cwd, roots);
    if (path === null) continue;
    let url = urlByPath.get(path);
    if (url === undefined) {
      if (urlByPath.size >= MAX_INGESTED_IMAGES) break;
      url = yield* readLocalImage(path).pipe(
        Effect.flatMap((image) => {
          const stored = input.findStored?.(image);
          return stored !== undefined
            ? Effect.succeed(stored)
            : saveUpload(image).pipe(Effect.map((saved) => saved.url));
        }),
        Effect.catch(() => Effect.succeed(undefined)),
      );
    }
    if (url === undefined) continue;
    urlByPath.set(path, url);
    replacements.set(target, url);
  }
  return {
    markdown: rewriteImageTargets(input.markdown, replacements),
    replacements,
  } satisfies AssistantImageIngestResult;
});
