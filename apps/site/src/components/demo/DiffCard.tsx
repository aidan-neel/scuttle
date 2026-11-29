import { FileText } from "@mynaui/icons-react";
import { Icon } from "@web/components/ui/Icon.tsx";

import { DIFF_FILE, DIFF_LINES, tokenize } from "@/lib/demo/content";
import type { TokenKind } from "@/lib/demo/content";

const TOKEN_TONE: Record<TokenKind, string> = {
  call: "text-fg",
  keyword: "text-input",
  number: "text-warning",
  plain: "text-fg-secondary",
  string: "text-success",
  type: "text-warning",
};

const FIRST_LINE = 12;

export const DiffCard = () => (
  <div className="overflow-hidden rounded-card bg-panel shadow-[inset_0_0_0_1px_var(--color-edge)]">
    <div className="flex h-8 items-center gap-2 border-b border-line px-3">
      <Icon icon={FileText} className="size-[0.9375rem] text-fg-muted" />
      <span className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary">
        {DIFF_FILE.path}
      </span>
      <span className="font-mono text-meta text-success tabular-nums">+{DIFF_FILE.added}</span>
      <span className="font-mono text-meta text-fg-faint tabular-nums">−0</span>
    </div>
    <div className="py-1.5 font-mono text-[0.75rem] leading-[1.25rem]">
      {DIFF_LINES.map((line, index) => (
        <div key={line} className="flex bg-success/[0.07] pr-3">
          <span className="w-9 shrink-0 pr-2 text-right text-fg-faint tabular-nums select-none">
            {FIRST_LINE + index}
          </span>
          <span className="w-4 shrink-0 text-success select-none">+</span>
          <span className="min-w-0 truncate whitespace-pre">
            {tokenize(line).map((token, tokenIndex) => (
              <span key={tokenIndex} className={TOKEN_TONE[token.kind]}>
                {token.text}
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  </div>
);
