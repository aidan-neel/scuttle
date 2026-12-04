import {
  Check as CheckIcon,
  Copy as CopyIcon,
  DangerTriangle as DangerTriangleIcon,
} from "@mynaui/icons-react";
import { useState } from "react";
import { useTheme } from "@/components/settings/preferences.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { useHighlightedCode } from "./codeHighlight.ts";

type CopyState = "idle" | "copied" | "failed";

const COPY_LABEL: Record<CopyState, string> = {
  idle: "Copy code",
  copied: "Copied",
  failed: "Copy failed",
};

const COPY_ICON = { idle: CopyIcon, copied: CheckIcon, failed: DangerTriangleIcon };

const EDGE = "h-[0.6875rem] self-end border-t border-edge";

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
  const tokens = useHighlightedCode(code, streaming ? undefined : lang, appearance);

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
              "size-[0.8125rem]",
              copy === "copied" && "text-success",
              copy === "failed" && "text-danger",
            )}
          />
        </Button>
        <span aria-hidden className={cn(EDGE, "w-2.5 rounded-tr-card border-r")} />
      </figcaption>
      <pre className="overflow-x-auto rounded-b-card border-x border-b border-edge px-4 pt-2 pb-3.5 font-mono text-[0.8125rem] leading-[1.6] text-fg-secondary">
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
    </figure>
  );
}
