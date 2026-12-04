import { Copy as CopyIcon, Check as CheckIcon } from "@mynaui/icons-react";
import { useState } from "react";
import { useTheme } from "@/components/settings/preferences.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useHighlightedCode } from "./codeHighlight.ts";

export function CodeBlock({
  code,
  lang,
  streaming = false,
}: {
  readonly code: string;
  readonly lang?: string | undefined;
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
    <div className="relative my-3 overflow-hidden rounded-card bg-chrome font-sans">
      <div className="absolute top-3 right-2.5 flex items-center gap-1 rounded-chip bg-chrome pl-1">
        <span className="font-mono text-meta text-fg-muted">{lang || "text"}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copied ? "Copied" : "Copy code"}
          onClick={copy}
          className="text-fg-muted"
        >
          <Icon icon={copied ? CheckIcon : CopyIcon} className="size-[0.8125rem]" />
        </Button>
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
