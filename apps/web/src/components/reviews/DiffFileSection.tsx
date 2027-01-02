import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { ReviewDiffFile, ReviewFinding, ReviewSeverity } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { useTheme } from "@/components/settings/preferences.ts";
import { useHighlightedCode } from "@/components/thread/codeHighlight.ts";
import type { HighlightedLines } from "@/components/thread/codeHighlightProtocol.ts";
import { InlineCodeText } from "@/components/ui/CodePill.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { type DiffHunk, splitHunks } from "@/components/supervision/diffHunks.ts";
import { HunkActions } from "@/components/supervision/HunkActions.tsx";
import type { HunkVerdicts } from "@/components/supervision/useHunkVerdicts.ts";
import { cn } from "@/lib/utils.ts";
import { SeverityText } from "./ReviewBadges.tsx";
import {
  annotateDiff,
  type AnnotatedRow,
  diffCode,
  type DiffLine,
  type DiffLineKind,
  parsePatch,
  pathLanguage,
  splitPath,
} from "./reviewDiff.ts";

const OPEN_ROW_LIMIT = 800;

const STATUS_LABEL: Record<ReviewDiffFile["status"], string | null> = {
  added: "Added",
  deleted: "Deleted",
  renamed: "Renamed",
  modified: null,
};

const LINE_TONE: Record<DiffLineKind, string> = {
  add: "bg-(--diff-add-bg)",
  remove: "bg-(--diff-remove-bg)",
  context: "",
};

const SIGN: Record<DiffLineKind, { readonly text: string; readonly tone: string }> = {
  add: { text: "+", tone: "text-(--diff-add-fg)" },
  remove: { text: "−", tone: "text-(--diff-remove-fg)" },
  context: { text: "", tone: "" },
};

const GUTTER_TONE: Record<ReviewSeverity, string> = {
  high: "bg-danger/22 text-fg",
  medium: "bg-warning/22 text-fg",
  low: "bg-input/22 text-fg",
  info: "bg-fg/14 text-fg",
};

const GRID = "grid grid-cols-[2.75rem_2.75rem_1.25rem_minmax(0,1fr)]";

export type OpenFinding = (finding: ReviewFinding) => void;

function DiffFinding({
  finding,
  onOpen,
}: {
  readonly finding: ReviewFinding;
  readonly onOpen: OpenFinding;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-diff-finding={finding.id}
      onClick={() => onOpen(finding)}
      className="flex w-full scroll-m-24 cursor-pointer items-start gap-2.5 rounded-row bg-raised shadow-raised px-3 py-2.5 text-left font-sans outline-none transition-colors duration-(--dur-hover) hover:bg-hover focus-visible:shadow-focus"
    >
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body leading-5 font-medium text-pretty wrap-anywhere text-fg">
          <SeverityText severity={finding.severity} /> <InlineCodeText text={finding.title} />
        </span>
        <span className="line-clamp-3 text-label leading-5 text-pretty wrap-anywhere text-fg-secondary">
          <InlineCodeText text={finding.summary} />
        </span>
      </span>
    </button>
  );
}

function CodeRow({
  row,
  covering,
  tokens,
}: {
  readonly row: DiffLine;
  readonly covering: ReadonlyArray<ReviewFinding>;
  readonly tokens: HighlightedLines[number] | undefined;
}) {
  const sign = SIGN[row.kind];
  const severity = covering[0]?.severity;
  const gutter = cn(
    "pr-2.5 text-right text-fg-muted select-none tabular-nums",
    severity !== undefined && GUTTER_TONE[severity],
  );

  return (
    <div
      data-diff-line={row.newLine ?? undefined}
      className={cn(GRID, "scroll-m-24", LINE_TONE[row.kind])}
    >
      <span className={gutter}>{row.oldLine}</span>
      <span className={gutter}>{row.newLine}</span>
      <span aria-hidden className={cn("text-center select-none", sign.tone)}>
        {sign.text}
      </span>
      <span className="pr-4 wrap-anywhere whitespace-pre-wrap text-fg">
        {tokens === undefined
          ? row.text
          : tokens.map((token, index) => (
              <span
                key={index}
                style={token.color === undefined ? undefined : { color: token.color }}
              >
                {token.content}
              </span>
            ))}
      </span>
    </div>
  );
}

function HunkRow({
  hunk,
  text,
  first,
  verdicts,
}: {
  readonly hunk: DiffHunk | undefined;
  readonly text: string;
  readonly first: boolean;
  readonly verdicts: HunkVerdicts | null;
}) {
  if (hunk === undefined || verdicts === null) {
    return first && text === "" ? null : (
      <div className={cn(GRID, "h-8 items-center bg-fg/4 text-meta text-fg-muted")}>
        <span className="col-start-4 truncate pr-4">{text === "" ? "…" : text}</span>
      </div>
    );
  }
  const { state, busy, error } = verdicts.entryOf(hunk);
  return (
    <div className="bg-fg/4">
      <HunkActions
        hunk={hunk}
        state={state}
        busy={busy}
        error={error}
        heading={`${hunk.range} ${text}`.trimEnd()}
        inset="pl-[6.75rem]"
        onKeep={verdicts.keep}
        onReject={verdicts.reject}
        onComment={verdicts.comment}
        onUndo={verdicts.undo}
      />
    </div>
  );
}

function DiffRows({
  rows,
  hunks,
  verdicts,
  highlighted,
  onOpenFinding,
}: {
  readonly rows: ReadonlyArray<AnnotatedRow>;
  /** In the order of the hunk rows. */
  readonly hunks: ReadonlyArray<DiffHunk>;
  readonly verdicts: HunkVerdicts | null;
  readonly highlighted: HighlightedLines | null;
  readonly onOpenFinding: OpenFinding;
}) {
  let codeLine = -1;
  let hunkIndex = -1;

  return rows.map(({ row, covering, anchored }, index) => {
    if (row.kind === "hunk") {
      hunkIndex += 1;
      return (
        <HunkRow
          key={index}
          hunk={hunks[hunkIndex]}
          text={row.text}
          first={index === 0}
          verdicts={verdicts}
        />
      );
    }
    codeLine += 1;
    return (
      <div key={index}>
        <CodeRow row={row} covering={covering} tokens={highlighted?.[codeLine]} />
        {anchored.length > 0 && (
          <div className="flex flex-col gap-2 bg-canvas py-2 pr-3 pl-3">
            {anchored.map((finding) => (
              <DiffFinding key={finding.id} finding={finding} onOpen={onOpenFinding} />
            ))}
          </div>
        )}
      </div>
    );
  });
}

function FileBody({
  file,
  findings,
  verdicts,
  onOpenFinding,
}: {
  readonly file: ReviewDiffFile;
  readonly findings: ReadonlyArray<ReviewFinding>;
  readonly verdicts: HunkVerdicts | null;
  readonly onOpenFinding: OpenFinding;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { appearance } = useTheme();
  const rows = parsePatch(file.patch);
  const { rows: annotated, outside } = annotateDiff(rows, findings);
  const highlighted = useHighlightedCode(
    ref,
    diffCode(rows),
    pathLanguage(file.path),
    appearance,
    false,
  );

  return (
    <div
      ref={ref}
      className="overflow-hidden rounded-b-card bg-panel font-mono text-[0.78125rem] leading-[1.375rem] [content-visibility:auto] [contain-intrinsic-size:auto_24rem]"
    >
      {outside.length > 0 && (
        <div className="flex flex-col gap-2 bg-canvas px-3 py-2">
          {outside.map((finding) => (
            <DiffFinding key={finding.id} finding={finding} onOpen={onOpenFinding} />
          ))}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="px-4 py-3 font-sans text-label text-fg-muted">No text changes</p>
      ) : (
        <DiffRows
          rows={annotated}
          hunks={splitHunks(file.path, file.patch)}
          verdicts={verdicts}
          highlighted={highlighted}
          onOpenFinding={onOpenFinding}
        />
      )}
    </div>
  );
}

export function DiffFileSection({
  file,
  findings,
  targeted,
  verdicts,
  onOpenFinding,
}: {
  readonly file: ReviewDiffFile;
  readonly findings: ReadonlyArray<ReviewFinding>;
  readonly targeted: boolean;
  /** Null when no thread wrote this code, so nobody can act on a verdict. */
  readonly verdicts: HunkVerdicts | null;
  readonly onOpenFinding: OpenFinding;
}) {
  const [override, setOverride] = useState<boolean | null>(null);
  const open = override ?? (targeted || file.additions + file.deletions <= OPEN_ROW_LIMIT);
  const { directory, name } = splitPath(file.path);
  const status = STATUS_LABEL[file.status];

  return (
    <section data-diff-file={file.path} aria-label={file.path} className="scroll-mt-0">
      <h3 className="sticky top-0 z-10 bg-canvas">
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={() => setOverride(!open)}
          className={cn(
            "flex h-10 w-full cursor-pointer items-center gap-2 bg-panel px-3 text-left font-normal outline-none transition-colors duration-(--dur-hover) hover:bg-raised focus-visible:shadow-focus",
            open ? "rounded-t-card" : "rounded-card",
          )}
        >
          <Icon
            icon={ChevronDownIcon}
            className={cn(
              "size-3.5 shrink-0 text-fg-muted transition-[rotate] duration-(--dur-hover) ease-hover",
              !open && "-rotate-90",
            )}
          />
          <span
            title={file.oldPath === undefined ? file.path : `${file.oldPath} → ${file.path}`}
            className="flex min-w-0 flex-1 font-mono text-label"
          >
            <span className="min-w-0 truncate text-fg-muted">{directory}</span>
            <span className="max-w-full shrink-0 truncate text-fg">{name}</span>
          </span>
          {status !== null && <span className="text-meta text-fg-muted">{status}</span>}
          <span className="shrink-0 font-mono text-meta tabular-nums">
            <span className="text-(--diff-add-fg)">+{file.additions}</span>{" "}
            <span className="text-(--diff-remove-fg)">−{file.deletions}</span>
          </span>
        </button>
      </h3>
      {open && (
        <FileBody
          file={file}
          findings={findings}
          verdicts={verdicts}
          onOpenFinding={onOpenFinding}
        />
      )}
    </section>
  );
}
