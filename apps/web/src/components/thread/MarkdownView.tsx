import { Check as CheckIcon } from "@mynaui/icons-react";
import type { Token, Tokens } from "marked";
import { memo, type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";
import { openExternalLinkClick } from "@/components/git/gitApi.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { easeOut } from "@/lib/motion.ts";
import { InlineCode } from "./CheckoutFileViewer.tsx";
import { EntityLink, renderEntityText } from "./EntityHoverCards.tsx";
import { classifyLinkTarget, hasCustomLabel } from "./entityLinks.ts";
import { CodeBlock } from "./MarkdownCodeBlock.tsx";
import {
  createMarkdownStreamCache,
  lexStreamingMarkdown,
  type MarkdownStreamCache,
  openTailStart,
} from "./markdownStream.ts";
import { lexMarkdown } from "./markdownLex.ts";
import { groupImageBlocks, toGalleryImage } from "./markdownImages.ts";
import { groupMessageBlocks } from "./markdownMessages.ts";
import { withoutTaskCheckbox } from "./markdownTasks.ts";
import {
  InlineMarkdownImage,
  MarkdownGalleryScope,
  MarkdownImages,
} from "./MarkdownImageGallery.tsx";
import { useSmoothedStream } from "./useSmoothedStream.ts";

const MAX_STREAM_CACHES = 128;
const BLOCK_REVEAL: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
const BLOCK_REVEAL_TIMING = { duration: 160, easing: `cubic-bezier(${easeOut.join(",")})` };

const streamCaches = new Map<string, MarkdownStreamCache>();

const renderInline = (
  tokens: ReadonlyArray<Token> | undefined,
  keyPrefix: string,
  linkify = true,
  openEnd = false,
): ReactNode => {
  if (!tokens || tokens.length === 0) return null;
  const openFrom = openEnd ? openTailStart(tokens) : tokens.length;
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    const open = idx >= openFrom;
    switch (token.type) {
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens) {
          return <span key={key}>{renderInline(t.tokens, key, linkify, open)}</span>;
        }
        return linkify ? renderEntityText(t.text, key, { holdGrowingKeys: open }) : t.text;
      }
      case "strong":
        return (
          <strong
            key={key}
            className="font-semibold text-fg [-webkit-text-stroke:var(--prose-strong-stroke,0px)_currentColor]"
          >
            {renderInline((token as Tokens.Strong).tokens, key, linkify, open)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className="italic">
            {renderInline((token as Tokens.Em).tokens, key, linkify, open)}
          </em>
        );
      case "del":
        return (
          <del key={key} className="text-fg-muted line-through">
            {renderInline((token as Tokens.Del).tokens, key, linkify, open)}
          </del>
        );
      case "codespan":
        return <InlineCode key={key} text={(token as Tokens.Codespan).text} />;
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
            tabIndex={0}
            onClick={openExternalLinkClick}
            className="rounded-[0.1875rem] text-input underline decoration-input/40 underline-offset-2 outline-none transition-colors hover:decoration-input focus-visible:shadow-focus"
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

const BODY_CLASS =
  "font-[family-name:var(--prose-font,inherit)] text-[length:var(--prose-size,0.875rem)] leading-[1.62] text-fg";

const TITLE_CLASS =
  "font-display font-medium tracking-[var(--prose-heading-tracking,-0.025em)] text-fg";

const HEADING_TAGS = ["h3", "h4", "h5", "h6"] as const;

const listIndentClass = (list: Tokens.List) => {
  if (!list.ordered) return "pl-5";

  const lastMarker = (typeof list.start === "number" ? list.start : 1) + list.items.length - 1;
  return lastMarker < 100 ? "pl-[1.375rem]" : "pl-9";
};

function TaskCheckbox({ checked }: { readonly checked: boolean }) {
  return (
    <span className="grid h-lh shrink-0 place-items-center *:[grid-area:1/1]">
      <input
        type="checkbox"
        checked={checked}
        disabled
        readOnly
        className="size-3.5 appearance-none rounded-[0.25rem] bg-fg/4 shadow-[inset_0_0_0_1px_var(--color-edge-strong)] checked:bg-primary checked:shadow-none"
      />
      {checked && <Icon icon={CheckIcon} strokeWidth={2.5} className="size-3 text-on-primary" />}
    </span>
  );
}

const renderBlock = (token: Token, key: string, streaming = false, openEnd = false): ReactNode => {
  switch (token.type) {
    case "space":
      return null;
    case "paragraph":
      return (
        <p key={key} className="my-4 leading-[1.65] text-fg first:mt-0 last:mb-0">
          {renderInline((token as Tokens.Paragraph).tokens, key, true, openEnd)}
        </p>
      );
    case "heading": {
      const h = token as Tokens.Heading;
      const sizeClass =
        h.depth === 1
          ? `mt-5 mb-2 text-[length:calc(1.1875rem*var(--prose-heading-scale,1))] ${TITLE_CLASS}`
          : h.depth === 2
            ? `mt-4 mb-2 text-[length:calc(1.03125rem*var(--prose-heading-scale,1))] ${TITLE_CLASS}`
            : "mt-3.5 mb-1.5 text-[length:calc(0.9375rem*var(--prose-heading-scale,1))] font-medium text-fg";
      const Heading = HEADING_TAGS[Math.min(h.depth, HEADING_TAGS.length) - 1] ?? "h6";
      return (
        <Heading key={key} className={sizeClass}>
          {renderInline(h.tokens, key, true, openEnd)}
        </Heading>
      );
    }
    case "code": {
      const c = token as Tokens.Code;
      return <CodeBlock key={key} code={c.text} streaming={streaming} lang={c.lang || undefined} />;
    }
    case "blockquote":
      return (
        <blockquote
          key={key}
          className="my-3 border-l-2 border-edge-strong pl-3.5 text-fg-secondary"
        >
          {renderBlocks((token as Tokens.Blockquote).tokens, key, streaming, openEnd)}
        </blockquote>
      );
    case "list": {
      const list = token as Tokens.List;
      const Tag = list.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`my-3.5 space-y-1.5 ${listIndentClass(list)} text-fg first:mt-0 last:mb-0 ${list.ordered ? "list-decimal" : "list-disc"} marker:text-fg-muted`}
        >
          {list.items.map((item, itemIdx) => {
            const itemKey = `${key}-li-${itemIdx}`;
            const body = renderBlocks(
              item.task ? withoutTaskCheckbox(item.tokens) : item.tokens,
              itemKey,
              streaming,
              openEnd && itemIdx === list.items.length - 1,
            );

            return item.task ? (
              <li key={itemKey} className="-ml-5 flex list-none gap-2 leading-[1.6]">
                <TaskCheckbox checked={item.checked === true} />
                <div className="min-w-0 flex-1">{body}</div>
              </li>
            ) : (
              <li key={itemKey} className="leading-[1.6] pl-0.5">
                {body}
              </li>
            );
          })}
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
                    {renderInline(
                      cell.tokens,
                      `${key}-th-${ci}`,
                      true,
                      openEnd && tbl.rows.length === 0,
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tbl.rows.map((row, ri) => (
                <tr key={`${key}-tr-${ri}`} className="border-b border-line/60 last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={`${key}-td-${ri}-${ci}`} className="px-3 py-2 text-fg">
                      {renderInline(
                        cell.tokens,
                        `${key}-td-${ri}-${ci}`,
                        true,
                        openEnd && ri === tbl.rows.length - 1,
                      )}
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
        <span key={key}>{renderInline(t.tokens, key, true, openEnd)}</span>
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
  openEnd = false,
): ReactNode =>
  groupImageBlocks(tokens).map((part, idx, parts) => {
    const key = `${keyPrefix}-${idx}`;
    return part.kind === "images" ? (
      <MarkdownImages key={key} images={part.images} />
    ) : (
      renderBlock(part.token, key, streaming, openEnd && idx === parts.length - 1)
    );
  });

const MarkdownBlock = memo(function MarkdownBlock({
  token,
  blockKey,
  streaming = false,
  openEnd = false,
}: {
  readonly token: Token;
  readonly blockKey: string;
  readonly streaming?: boolean;
  readonly openEnd?: boolean;
}) {
  return renderBlock(token, blockKey, streaming, openEnd);
});

function MarkdownBlocks({
  bubbles,
  tokens,
  settledCount,
  openEnd = false,
}: {
  readonly tokens: ReadonlyArray<Token>;
  readonly bubbles: boolean;
  readonly settledCount: number;
  readonly openEnd?: boolean;
}) {
  const parts = groupImageBlocks(tokens);
  const blocks = parts.map((part, idx) => {
    const key = `b-${idx}`;
    return part.kind === "images" ? (
      <MarkdownImages key={key} images={part.images} />
    ) : (
      <MarkdownBlock
        key={key}
        token={part.token}
        blockKey={key}
        streaming={part.index >= settledCount}
        openEnd={openEnd && part.index === tokens.length - 1}
      />
    );
  });

  if (!bubbles) return blocks;

  return groupMessageBlocks(parts).map((group) =>
    group.kind === "block" ? (
      blocks[group.index]
    ) : (
      <div key={group.index} data-message-bubble="">
        {group.indices.map((index) => blocks[index])}
      </div>
    ),
  );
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

function useBlockReveal() {
  const bodyRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<WeakSet<Element> | null>(null);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body === null) return;

    const firstCommit = seenRef.current === null;
    const seen = seenRef.current ?? new WeakSet<Element>();
    seenRef.current = seen;
    for (const block of body.children) {
      if (seen.has(block)) continue;

      seen.add(block);
      if (!firstCommit) block.animate(BLOCK_REVEAL, BLOCK_REVEAL_TIMING);
    }
  });

  return bodyRef;
}

function MarkdownBody({
  text,
  live,
  softWrapped,
  bubbles,
}: {
  readonly text: string;
  readonly live: boolean;
  readonly softWrapped: boolean;
  readonly bubbles: boolean;
}) {
  const cacheId = useId();
  const bodyRef = useBlockReveal();

  useEffect(
    () => () => {
      streamCaches.delete(cacheId);
    },
    [cacheId],
  );

  const { settled, tail, openEnd } = live
    ? lexStreamingMarkdown(text, getStreamCache(cacheId))
    : { settled: lexMarkdown(text, softWrapped), tail: [], openEnd: false };

  return (
    <div ref={bodyRef} className={BODY_CLASS}>
      <MarkdownBlocks
        bubbles={bubbles}
        tokens={live ? [...settled, ...tail] : settled}
        settledCount={settled.length}
        openEnd={openEnd}
      />
    </div>
  );
}

function SmoothedMarkdownBody({
  content,
  streaming,
  softWrapped,
  bubbles,
}: {
  readonly content: string;
  readonly streaming: boolean;
  readonly softWrapped: boolean;
  readonly bubbles: boolean;
}) {
  const { text, typing } = useSmoothedStream(content, streaming);
  return (
    <MarkdownBody
      bubbles={bubbles}
      text={text}
      live={streaming || typing}
      softWrapped={softWrapped}
    />
  );
}

interface MarkdownViewProps {
  readonly bubbles?: boolean;
  readonly content: string;
  readonly streaming?: boolean;
  /** Hard-wrapped documents: a single newline is a space instead of a line break. */
  readonly softWrapped?: boolean;
}

export const MarkdownView = memo(function MarkdownView({
  content,
  streaming = false,
  softWrapped = false,
  bubbles = false,
}: MarkdownViewProps) {
  return (
    <MarkdownGalleryScope markdown={content}>
      <SmoothedMarkdownBody
        bubbles={bubbles}
        content={content}
        streaming={streaming}
        softWrapped={softWrapped}
      />
    </MarkdownGalleryScope>
  );
});

/** Markdown whose caller paces `text` in from `content` with `useSmoothedStream`, `live` until it lands. */
export const PacedMarkdownView = memo(function PacedMarkdownView({
  content,
  text,
  live,
  bubbles = false,
}: {
  readonly bubbles?: boolean;
  readonly content: string;
  readonly text: string;
  readonly live: boolean;
}) {
  return (
    <MarkdownGalleryScope markdown={content}>
      <MarkdownBody bubbles={bubbles} text={text} live={live} softWrapped={false} />
    </MarkdownGalleryScope>
  );
});
