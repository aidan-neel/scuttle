import {
  Check as CheckIcon,
  Copy as CopyIcon,
  DangerTriangle as DangerTriangleIcon,
} from "@mynaui/icons-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { useTheme } from "@/components/settings/preferences.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { useHighlightedCode } from "./codeHighlight.ts";
import type { HighlightedLines } from "./codeHighlightProtocol.ts";
import { normalizeCodeLanguage } from "./codeLanguages.ts";
import { diffRowKinds, type DiffRowKind } from "./diffRows.ts";
import { useScrollOverflow } from "./useScrollOverflow.ts";

type CopyState = "idle" | "copied" | "failed";

const COPY_LABEL: Record<CopyState, string> = {
  idle: "Copy code",
  copied: "Copied",
  failed: "Copy failed",
};

const COPY_ICON = { idle: CopyIcon, copied: CheckIcon, failed: DangerTriangleIcon };

const EDGE = "h-[0.6875rem] self-end border-t border-edge";

const ARROW_SCROLL: Partial<Record<string, number>> = { ArrowLeft: -40, ArrowRight: 40 };

const scrollWithKeys = (event: KeyboardEvent<HTMLPreElement>) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;

  const pre = event.currentTarget;
  const step = ARROW_SCROLL[event.key];
  if (step !== undefined) {
    event.preventDefault();
    pre.scrollBy({ left: step });
    return;
  }

  if (event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  pre.scrollTo({ left: event.key === "Home" ? 0 : pre.scrollWidth });
};

const DIFF_ROW = "-mx-4 block w-max min-w-[calc(100%_+_2rem)] px-4";

const DIFF_ROW_KIND: Record<DiffRowKind, string> = {
  add: "bg-(--diff-add-bg) text-(--diff-add-fg)",
  remove: "bg-(--diff-remove-bg) text-(--diff-remove-fg)",
};

const plainLines = (code: string): HighlightedLines =>
  code.split("\n").map((content) => [{ content }]);

function CodeLines({
  lines,
  rowKinds,
}: {
  readonly lines: HighlightedLines;
  readonly rowKinds: ReadonlyArray<DiffRowKind | null> | null;
}) {
  return lines.map((line, lineIdx) => {
    const kind = rowKinds?.[lineIdx] ?? null;
    return (
      <span key={lineIdx} className={kind === null ? undefined : cn(DIFF_ROW, DIFF_ROW_KIND[kind])}>
        {line.map((tok, tokIdx) => (
          <span
            key={tokIdx}
            style={kind === null && tok.color !== undefined ? { color: tok.color } : undefined}
          >
            {tok.content}
          </span>
        ))}
        {lineIdx < lines.length - 1 ? "\n" : null}
      </span>
    );
  });
}

export function CodeBlock({
  code,
  lang,
  streaming = false,
}: {
  readonly code: string;
  readonly lang?: string | undefined;
  readonly streaming?: boolean;
}) {
  const [copy, setCopy] = useState<CopyState>("idle");
  const { appearance } = useTheme();
  const preRef = useRef<HTMLPreElement>(null);
  const tokens = useHighlightedCode(preRef, code, lang, appearance, streaming);
  const overflowing = useScrollOverflow(preRef, code, streaming);
  const rowKinds = !streaming && normalizeCodeLanguage(lang) === "diff" ? diffRowKinds(code) : null;

  const onCopy = () => {
    const write = navigator.clipboard?.writeText(code);
    if (write === undefined) setCopy("failed");
    else
      write.then(
        () => setCopy("copied"),
        () => setCopy("failed"),
      );
    setTimeout(() => setCopy("idle"), 1600);
  };

  return (
    <figure className="my-3 min-w-0 font-sans">
      <figcaption className="flex h-[1.375rem] items-center">
        <span aria-hidden className={cn(EDGE, "w-2.5 rounded-tl-card border-l")} />
        <span className="px-1.5 font-mono text-meta leading-none text-fg-muted">
          {lang || "text"}
        </span>
        <span aria-hidden className={cn(EDGE, "flex-1")} />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={COPY_LABEL[copy]}
          onClick={onCopy}
          className="mx-0.5 text-fg-muted"
        >
          <Icon
            icon={COPY_ICON[copy]}
            className={cn(
              "size-4",
              copy === "copied" && "text-success",
              copy === "failed" && "text-danger",
            )}
          />
        </Button>
        <span aria-hidden className={cn(EDGE, "w-2.5 rounded-tr-card border-r")} />
      </figcaption>
      <pre
        ref={preRef}
        role={overflowing ? "region" : undefined}
        aria-label={overflowing ? "Code, scroll horizontally" : undefined}
        tabIndex={overflowing ? 0 : undefined}
        onKeyDown={overflowing ? scrollWithKeys : undefined}
        className={cn(
          "overflow-x-auto rounded-b-card border-x border-b border-edge px-4 pt-2 pb-3.5 font-mono text-[0.8125rem] leading-[1.6] text-fg-secondary",
          overflowing && "focus-visible:shadow-[var(--shadow-focus)] focus-visible:outline-none",
        )}
      >
        <code>
          {streaming ? code : <CodeLines lines={tokens ?? plainLines(code)} rowKinds={rowKinds} />}
        </code>
      </pre>
    </figure>
  );
}
