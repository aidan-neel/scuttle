import { Copy as CopyIcon, Check as CheckIcon } from "@mynaui/icons-react";
import type { Token, Tokens } from "marked";
import { useReducedMotion } from "motion/react";
import { memo, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTheme } from "@/components/settings/preferences.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { useHighlightedCode } from "./codeHighlight.ts";
import { EntityLink, renderEntityText } from "./EntityHoverCards.tsx";
import { classifyLinkTarget, hasCustomLabel } from "./entityLinks.ts";
import {
  createMarkdownStreamCache,
  lexStreamingMarkdown,
  type MarkdownStreamCache,
} from "./markdownStream.ts";
import { lexMarkdown } from "./markdownLex.ts";
import { groupImageBlocks, toGalleryImage } from "./markdownImages.ts";
import {
  InlineMarkdownImage,
  MarkdownGalleryScope,
  MarkdownImages,
} from "./MarkdownImageGallery.tsx";

const MIN_CHARS_PER_SECOND = 90;
const CATCHUP_PER_SECOND = 7;
const MAX_LAG_CHARS = 480;
const MAX_FRAME_SECONDS = 0.05;
const STREAM_PAINT_INTERVAL_MS = 33;
const MAX_STREAM_CACHES = 128;

const streamCaches = new Map<string, MarkdownStreamCache>();

function useSmoothedStream(content: string, streaming: boolean) {
  const reducedMotion = useReducedMotion() === true;
  const animate = streaming && !reducedMotion && !isSoftwareRenderer();
  const target = content.length;
  const targetRef = useRef(target);
  const positionRef = useRef(target);
  const lastPaintRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const lastTimeRef = useRef(0);
  const [shown, setShown] = useState(target);

  targetRef.current = target;

  useEffect(() => {
    if (!animate) {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      positionRef.current = targetRef.current;
      lastPaintRef.current = 0;
      return;
    }

    positionRef.current = Math.min(Math.max(positionRef.current, target - MAX_LAG_CHARS), target);
    if (positionRef.current >= target || frameRef.current !== null) {
      return;
    }

    lastTimeRef.current = performance.now();
    const tick = (now: number) => {
      const currentTarget = targetRef.current;
      const elapsed = Math.min((now - lastTimeRef.current) / 1000, MAX_FRAME_SECONDS);
      lastTimeRef.current = now;
      positionRef.current = Math.min(
        Math.max(positionRef.current, currentTarget - MAX_LAG_CHARS),
        currentTarget,
      );
      const backlog = currentTarget - positionRef.current;
      const velocity = Math.max(MIN_CHARS_PER_SECOND, backlog * CATCHUP_PER_SECOND);
      positionRef.current = Math.min(currentTarget, positionRef.current + velocity * elapsed);
      const done = positionRef.current >= currentTarget;
      if (done || now - lastPaintRef.current >= STREAM_PAINT_INTERVAL_MS) {
        lastPaintRef.current = now;
        setShown(Math.floor(positionRef.current));
      }
      if (!done) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        frameRef.current = null;
      }
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [animate, target]);

  useEffect(
    () => () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    },
    [],
  );

  return animate ? content.slice(0, Math.min(shown, target)) : content;
}

function CodeBlock({
  code,
  lang,
  streaming = false,
}: {
  readonly code: string;
  readonly lang?: string;
  readonly streaming?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const { appearance } = useTheme();
  const tokens = useHighlightedCode(code, streaming ? undefined : lang, appearance);

  const copy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="group/code relative my-3 overflow-hidden rounded-card border border-edge bg-chrome/90">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-mono text-meta text-fg-muted">{lang || "text"}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-chip px-1.5 py-0.5 text-meta text-fg-muted transition-colors hover:bg-fg/6 hover:text-fg"
        >
          <Icon icon={copied ? CheckIcon : CopyIcon} className="size-[0.8125rem]" />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[0.8125rem] leading-[1.6] text-fg-secondary">
        <code>
          {tokens === null
            ? code
            : tokens.map((line, lineIdx) => (
                <span key={lineIdx}>
                  {line.map((tok, tokIdx) => (
                    <span
                      key={tokIdx}
                      style={tok.color !== undefined ? { color: tok.color } : undefined}
                    >
                      {tok.content}
                    </span>
                  ))}
                  {lineIdx < tokens.length - 1 ? "\n" : null}
                </span>
              ))}
        </code>
      </pre>
    </div>
  );
}

const renderInline = (
  tokens: ReadonlyArray<Token> | undefined,
  keyPrefix: string,
  linkify = true,
): ReactNode => {
  if (!tokens || tokens.length === 0) return null;
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens) return <span key={key}>{renderInline(t.tokens, key, linkify)}</span>;
        return linkify ? renderEntityText(t.text, key) : t.text;
      }
      case "strong":
        return (
          <strong key={key} className="font-semibold text-fg">
            {renderInline((token as Tokens.Strong).tokens, key, linkify)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className="italic">
            {renderInline((token as Tokens.Em).tokens, key, linkify)}
          </em>
        );
      case "del":
        return (
          <del key={key} className="text-fg-muted line-through">
            {renderInline((token as Tokens.Del).tokens, key, linkify)}
          </del>
        );
      case "codespan":
        return (
          <code
            key={key}
            className="rounded-[0.3125rem] bg-fg/7 box-decoration-clone px-1.5 py-0.5 font-mono text-[0.8125rem] font-normal text-fg"
          >
            {(token as Tokens.Codespan).text}
          </code>
        );
      case "link": {
        const link = token as Tokens.Link;
        const entity = linkify ? classifyLinkTarget(link.href, link.text) : null;
        if (entity !== null) {
          return (
            <EntityLink
              key={key}
              entity={entity}
              label={
                hasCustomLabel(entity, link.text, link.href)
                  ? renderInline(link.tokens, key, false)
                  : undefined
              }
            />
          );
        }
        return (
          <a
            key={key}
            href={link.href}
            target="_blank"
            rel="noreferrer"
            className="text-input underline decoration-input/40 underline-offset-2 transition-colors hover:decoration-input"
          >
            {renderInline(link.tokens, key, false)}
          </a>
        );
      }
      case "image":
        return (
          <InlineMarkdownImage
            key={key}
            image={toGalleryImage(token as Tokens.Image)}
            linked={!linkify}
          />
        );
      case "br":
        return <br key={key} />;
      default:
        return "raw" in token && typeof token.raw === "string" ? token.raw : null;
    }
  });
};

const renderBlock = (token: Token, key: string, streaming = false): ReactNode => {
  switch (token.type) {
    case "space":
      return null;
    case "paragraph":
      return (
        <p key={key} className="my-4 leading-[1.65] text-fg first:mt-0 last:mb-0">
          {renderInline((token as Tokens.Paragraph).tokens, key)}
        </p>
      );
    case "heading": {
      const h = token as Tokens.Heading;
      const sizeClass =
        h.depth === 1
          ? "mt-5 mb-2 font-display text-[1.1875rem] font-medium tracking-tight text-fg"
          : h.depth === 2
            ? "mt-4 mb-2 font-display text-[1.03125rem] font-medium tracking-tight text-fg"
            : "mt-3.5 mb-1.5 text-[0.9375rem] font-medium text-fg";
      return (
        <div key={key} className={sizeClass}>
          {renderInline(h.tokens, key)}
        </div>
      );
    }
    case "code": {
      const c = token as Tokens.Code;
      return (
        <CodeBlock
          key={key}
          code={c.text}
          streaming={streaming}
          {...(c.lang ? { lang: c.lang } : {})}
        />
      );
    }
    case "blockquote":
      return (
        <blockquote
          key={key}
          className="my-3 border-l-2 border-edge-strong pl-3.5 text-fg-secondary"
        >
          {renderBlocks((token as Tokens.Blockquote).tokens, key, streaming)}
        </blockquote>
      );
    case "list": {
      const list = token as Tokens.List;
      const Tag = list.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`my-3.5 space-y-1.5 pl-5 text-fg first:mt-0 last:mb-0 ${list.ordered ? "list-decimal" : "list-disc"} marker:text-fg-muted`}
        >
          {list.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className="leading-[1.6] pl-0.5">
              {renderBlocks(item.tokens, `${key}-li-${itemIdx}`, streaming)}
            </li>
          ))}
        </Tag>
      );
    }
    case "hr":
      return <hr key={key} className="my-4 border-line" />;
    case "table": {
      const tbl = token as Tokens.Table;
      return (
        <div key={key} className="my-3 overflow-x-auto rounded-card border border-line">
          <table className="w-full border-collapse text-left text-label">
            <thead>
              <tr className="border-b border-line bg-panel">
                {tbl.header.map((cell, ci) => (
                  <th key={`${key}-th-${ci}`} className="px-3 py-2 font-medium text-fg-secondary">
                    {renderInline(cell.tokens, `${key}-th-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tbl.rows.map((row, ri) => (
                <tr key={`${key}-tr-${ri}`} className="border-b border-line/60 last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={`${key}-td-${ri}-${ci}`} className="px-3 py-2 text-fg">
                      {renderInline(cell.tokens, `${key}-td-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "text": {
      const t = token as Tokens.Text;
      return t.tokens ? (
        <span key={key}>{renderInline(t.tokens, key)}</span>
      ) : (
        <span key={key}>{t.text}</span>
      );
    }
    default:
      return "raw" in token && typeof token.raw === "string" ? (
        <p key={key} className="my-2 whitespace-pre-wrap text-fg">
          {token.raw}
        </p>
      ) : null;
  }
};

const renderBlocks = (
  tokens: ReadonlyArray<Token>,
  keyPrefix: string,
  streaming = false,
): ReactNode =>
  groupImageBlocks(tokens).map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    return part.kind === "images" ? (
      <MarkdownImages key={key} images={part.images} />
    ) : (
      renderBlock(part.token, key, streaming)
    );
  });

const MarkdownBlock = memo(function MarkdownBlock({
  token,
  blockKey,
  streaming = false,
}: {
  readonly token: Token;
  readonly blockKey: string;
  readonly streaming?: boolean;
}) {
  return renderBlock(token, blockKey, streaming);
});

function MarkdownBlocks({
  tokens,
  settledCount,
}: {
  readonly tokens: ReadonlyArray<Token>;
  readonly settledCount: number;
}) {
  return groupImageBlocks(tokens).map((part, idx) => {
    const key = `b-${idx}`;
    return part.kind === "images" ? (
      <MarkdownImages key={key} images={part.images} />
    ) : (
      <MarkdownBlock
        key={key}
        token={part.token}
        blockKey={key}
        streaming={part.index >= settledCount}
      />
    );
  });
}

const getStreamCache = (cacheId: string): MarkdownStreamCache => {
  let cache = streamCaches.get(cacheId);
  if (!cache) {
    if (streamCaches.size >= MAX_STREAM_CACHES) {
      const oldest = streamCaches.keys().next().value;
      if (oldest !== undefined) streamCaches.delete(oldest);
    }
    cache = createMarkdownStreamCache();
    streamCaches.set(cacheId, cache);
  }
  return cache;
};

function StreamingMarkdownBody({ content }: { readonly content: string }) {
  const shown = useSmoothedStream(content, true);
  const cacheId = useId();

  useEffect(
    () => () => {
      streamCaches.delete(cacheId);
    },
    [cacheId],
  );

  const cache = getStreamCache(cacheId);
  const { settled, tail } = lexStreamingMarkdown(shown, cache);

  return (
    <div className="text-[0.875rem] leading-[1.62] text-fg">
      <MarkdownBlocks tokens={[...settled, ...tail]} settledCount={settled.length} />
    </div>
  );
}

const StaticMarkdownBody = memo(function StaticMarkdownBody({
  content,
  softWrapped,
}: {
  readonly content: string;
  readonly softWrapped: boolean;
}) {
  const tokens = lexMarkdown(content, softWrapped);
  return (
    <div className="text-[0.875rem] leading-[1.62] text-fg">
      <MarkdownBlocks tokens={tokens} settledCount={tokens.length} />
    </div>
  );
});

interface MarkdownViewProps {
  readonly content: string;
  readonly streaming?: boolean;
  /** Hard-wrapped documents: a single newline is a space instead of a line break. */
  readonly softWrapped?: boolean;
}

export const MarkdownView = memo(function MarkdownView({
  content,
  streaming = false,
  softWrapped = false,
}: MarkdownViewProps) {
  return (
    <MarkdownGalleryScope markdown={content}>
      {streaming ? (
        <StreamingMarkdownBody content={content} />
      ) : (
        <StaticMarkdownBody content={content} softWrapped={softWrapped} />
      )}
    </MarkdownGalleryScope>
  );
});
