import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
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

const MAX_INGESTED_IMAGES = 24;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export interface AssistantImageIngestInput {
  readonly markdown: string;
  readonly cwd: string;
  /** Directories whose images may be published; symlinks are resolved before comparing. */
  readonly roots: ReadonlyArray<string>;
  readonly findStored?: (image: SaveUploadInput) => string | undefined;
}

export interface AssistantImageIngestResult {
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
  if (replacements.size === 0) return source;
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

const realpathOrNull = (path: string): string | null => {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return null;
  }
};

const decodePercent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const localCandidates = (target: string, cwd: string): ReadonlyArray<string> => {
  if (target.length === 0 || target.startsWith("//") || target.startsWith("/api/attachments/")) {
    return [];
  }
  if (/^file:/i.test(target)) {
    try {
      return [NodeURL.fileURLToPath(target)];
    } catch {
      return [];
    }
  }
  const isWindowsPath = NodePath.sep === "\\" && /^[a-z]:[\\/]/i.test(target);
  if (URL_SCHEME.test(target) && !isWindowsPath) return [];
  return [...new Set([target, decodePercent(target)])].map((path) => NodePath.resolve(cwd, path));
};

const resolveWithinRoots = (
  target: string,
  cwd: string,
  roots: ReadonlyArray<string>,
): string | null => {
  for (const candidate of localCandidates(target, cwd)) {
    if (candidate.includes("\0")) continue;
    const real = realpathOrNull(candidate);
    if (real !== null && roots.some((root) => real.startsWith(`${root}${NodePath.sep}`))) {
      return real;
    }
  }
  return null;
};

/** Stores the local images a reply embeds and points its Markdown at the stored copies. */
export const ingestAssistantImages = Effect.fn("AssistantImageIngest.ingest")(function* (
  input: AssistantImageIngestInput,
  saveUpload: (image: SaveUploadInput) => Effect.Effect<UploadedAttachment, AttachmentServiceError>,
) {
  const roots = input.roots.map(realpathOrNull).filter((root) => root !== null);
  const targets = new Set<string>();
  visitMarkdownImages(lex(input.markdown), (token) => {
    if (token.type === "image" && token.href) targets.add(token.href);
  });

  const urlByPath = new Map<string, string>();
  const replacements = new Map<string, string>();
  for (const target of targets) {
    const path = resolveWithinRoots(target, input.cwd, roots);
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
