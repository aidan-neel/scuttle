import type { HunkVerdict } from "@scuttle/contracts";
import type { DiffLine, DiffLineKind } from "@/components/reviews/reviewDiff.ts";
import { cn } from "@/lib/utils.ts";
import { HunkHeader } from "./HunkHeader.tsx";
import type { ParsedHunk } from "./hunkHash.ts";
import type { HunkTasks } from "./useHunkTasks.ts";

const LINE_TONE: Record<DiffLineKind, string> = {
  add: "bg-(--diff-add-bg) text-fg",
  remove: "bg-(--diff-remove-bg) text-fg",
  context: "text-fg-secondary",
};

const SIGN: Record<DiffLineKind, { readonly text: string; readonly tone: string }> = {
  add: { text: "+", tone: "text-(--diff-add-fg)" },
  remove: { text: "−", tone: "text-(--diff-remove-fg)" },
  context: { text: "", tone: "" },
};

const LINE_NUMBER = "text-right text-micro leading-5 tabular-nums select-none";

function CodeLine({ line, targeted }: { readonly line: DiffLine; readonly targeted: boolean }) {
  const sign = SIGN[line.kind];
  const number = cn(LINE_NUMBER, targeted ? "font-bold text-fg" : "text-fg-muted");
  return (
    <div
      data-diff-line={line.newLine ?? undefined}
      data-targeted={targeted || undefined}
      className={cn(
        "grid h-5 grid-cols-[1.875rem_1.875rem_1.375rem_auto] type-mono-code",
        LINE_TONE[line.kind],
      )}
    >
      <span className={number}>{line.oldLine}</span>
      <span className={number}>{line.newLine}</span>
      <span aria-hidden className={cn("text-center select-none", sign.tone)}>
        {sign.text}
      </span>
      <span className="pr-3 whitespace-pre">{line.text}</span>
    </div>
  );
}

function HunkLines({
  hunk,
  targetLine,
}: {
  readonly hunk: ParsedHunk;
  readonly targetLine: number | null;
}) {
  return (
    <div className="overflow-x-auto py-1">
      <div className="w-max min-w-full">
        {hunk.lines.map((line, index) => (
          <CodeLine
            key={index}
            line={line}
            targeted={targetLine !== null && targetLine === line.newLine}
          />
        ))}
      </div>
    </div>
  );
}

export function DiffHunk({
  hunk,
  hash,
  verdict,
  targetLine,
  tasks,
}: {
  readonly hunk: ParsedHunk;
  /** Undefined while a verdict on this hunk cannot be saved yet. */
  readonly hash: string | undefined;
  readonly verdict: HunkVerdict | undefined;
  readonly targetLine: number | null;
  readonly tasks: HunkTasks;
}) {
  const { busy, error } = tasks.taskOf(hunk.filePath, hash);
  return (
    <section>
      <HunkHeader
        hunk={hunk}
        verdict={verdict}
        disabled={hash === undefined}
        busy={busy}
        error={error}
        onAction={async (action) =>
          hash !== undefined && tasks.run(hunk.filePath, hash, verdict?.comment ?? null, action)
        }
      />
      <HunkLines hunk={hunk} targetLine={targetLine} />
    </section>
  );
}
