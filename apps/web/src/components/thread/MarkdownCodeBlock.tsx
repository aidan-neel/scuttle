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

const DIFF_ROW = "-mx-3.5 block w-max min-w-[calc(100%_+_1.75rem)] px-3.5";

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
    <figure className="relative my-3 min-w-0 overflow-hidden rounded-card border border-edge bg-(--code-block-bg) font-sans first:mt-0 last:mb-0">
      {lang && (
        <figcaption className="flex h-8 items-center pr-10 pl-3.5 text-meta text-fg-muted">
          {lang}
        </figcaption>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={COPY_LABEL[copy]}
        onClick={onCopy}
        className={cn(
          "absolute right-1.5 z-1 bg-(--code-block-bg) text-fg-muted",
          lang ? "top-[0.3125rem]" : "top-[0.6875rem]",
        )}
      >
        <Icon
          icon={COPY_ICON[copy]}
          className={cn(
            "size-3.5",
            copy === "copied" && "text-success",
            copy === "failed" && "text-danger",
          )}
        />
      </Button>
      <pre
        ref={preRef}
        role={overflowing ? "region" : undefined}
        aria-label={overflowing ? "Code, scroll horizontally" : undefined}
        tabIndex={overflowing ? 0 : undefined}
        onKeyDown={overflowing ? scrollWithKeys : undefined}
        className={cn(
          "overflow-x-auto px-3.5 pb-3 font-mono text-[0.78125rem] leading-[1.6] text-fg-secondary",
          lang ? "pt-0.5" : "pt-3",
          overflowing &&
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary/50",
        )}
      >
        <code>
          {streaming ? code : <CodeLines lines={tokens ?? plainLines(code)} rowKinds={rowKinds} />}
        </code>
      </pre>
    </figure>
  );
}
