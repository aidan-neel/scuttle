import { ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { HunkVerdict, ReviewDiffFile } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { DiffHunk } from "./DiffHunk.tsx";
import { parseHunks } from "./hunkHash.ts";
import { type HunkHashes, useHunkHashes } from "./useHunkHashes.ts";
import { type HunkTasks, useHunkTasks, type VerdictWriter } from "./useHunkTasks.ts";

const OPEN_LINE_LIMIT = 800;

/** A new object each time, so asking for the same line twice scrolls to it twice. */
export interface DiffTarget {
  readonly filePath: string;
  readonly line: number | null;
}

export interface CaptainDiffPanelProps extends VerdictWriter {
  readonly files: ReadonlyArray<ReviewDiffFile>;
  readonly verdicts: ReadonlyArray<HunkVerdict>;
  /** False while saved verdicts are loading. */
  readonly verdictsReady: boolean;
  readonly target?: DiffTarget | null;
}

function FileHeader({
  file,
  open,
  onToggle,
}: {
  readonly file: ReviewDiffFile;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <h3 className="sticky top-0 z-10 bg-canvas">
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        className="flex h-[2.375rem] w-full cursor-pointer items-center gap-2 pr-2 pl-3 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus"
      >
        <Icon
          icon={ChevronDownIcon}
          className={cn(
            "size-3.5 shrink-0 text-fg-faint transition-[rotate] duration-(--dur-hover) ease-hover",
            !open && "-rotate-90",
          )}
        />
        <span
          title={file.oldPath === undefined ? file.path : `${file.oldPath} → ${file.path}`}
          className="min-w-0 flex-1 truncate type-mono-label font-semibold text-fg"
        >
          {file.path}
        </span>
        <span className="flex shrink-0 gap-2 text-meta font-normal tabular-nums">
          <span className={file.additions === 0 ? "text-fg-muted" : "text-(--diff-add-fg)"}>
            +{file.additions}
          </span>
          <span className={file.deletions === 0 ? "text-fg-muted" : "text-(--diff-remove-fg)"}>
            −{file.deletions}
          </span>
        </span>
      </button>
    </h3>
  );
}

function DiffFile({
  file,
  open,
  verdicts,
  verdictsReady,
  targetLine,
  hashes,
  tasks,
  onToggle,
}: {
  readonly file: ReviewDiffFile;
  readonly open: boolean;
  readonly verdicts: ReadonlyArray<HunkVerdict>;
  readonly verdictsReady: boolean;
  readonly targetLine: number | null;
  readonly hashes: HunkHashes;
  readonly tasks: HunkTasks;
  readonly onToggle: (open: boolean) => void;
}) {
  const hunks = parseHunks(file.path, file.patch);

  return (
    <section
      data-diff-file={file.path}
      aria-label={file.path}
      className="border-line not-first:border-t"
    >
      <FileHeader file={file} open={open} onToggle={() => onToggle(!open)} />
      {open && hunks.length === 0 && (
        <p className="px-3 pb-2.5 text-label text-fg-muted">No text changes</p>
      )}
      {open &&
        hunks.map((hunk) => {
          const hash = hashes.hashOf(hunk);
          return (
            <DiffHunk
              key={hunk.id}
              hunk={hunk}
              hash={verdictsReady ? hash : undefined}
              verdict={verdicts.find(
                (item) => item.contentHash === hash && item.filePath === hunk.filePath,
              )}
              targetLine={targetLine}
              tasks={tasks}
            />
          );
        })}
    </section>
  );
}

const startsOpen = (file: ReviewDiffFile) => file.additions + file.deletions <= OPEN_LINE_LIMIT;

// scrollIntoView also scrolls clipped ancestors, which shifts the app shell.
const verticalScroller = (from: HTMLElement): HTMLElement | null => {
  for (let element: HTMLElement | null = from; element; element = element.parentElement) {
    if (["auto", "scroll"].includes(getComputedStyle(element).overflowY)) return element;
  }
  return null;
};

const scrollToTarget = (root: HTMLElement, { filePath, line }: DiffTarget) => {
  const section = [...root.querySelectorAll<HTMLElement>("[data-diff-file]")].find(
    (element) => element.dataset["diffFile"] === filePath,
  );
  if (!section) return;
  const scroller = verticalScroller(root);
  if (!scroller) return;
  const row = line === null ? null : section.querySelector(`[data-diff-line="${line}"]`);
  const view = scroller.getBoundingClientRect();
  const box = (row ?? section).getBoundingClientRect();
  const inset = row ? (view.height - box.height) / 2 : 0;
  scroller.scrollTo({ top: Math.round(scroller.scrollTop + box.top - view.top - inset) });
};

export function CaptainDiffPanel({
  files,
  verdicts,
  verdictsReady,
  target = null,
  onSaveVerdict,
  onDeleteVerdict,
}: CaptainDiffPanelProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hashes: HunkHashes = useHunkHashes(files);
  const tasks = useHunkTasks({ onSaveVerdict, onDeleteVerdict });
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [shownTarget, setShownTarget] = useState<DiffTarget | null>(null);
  const toggle = (path: string, open: boolean) =>
    setToggled((current) => new Map(current).set(path, open));

  if (target !== shownTarget) {
    setShownTarget(target);
    if (target !== null) toggle(target.filePath, true);
  }

  useEffect(() => {
    if (target !== null && rootRef.current !== null) scrollToTarget(rootRef.current, target);
  }, [target]);

  return (
    <div
      ref={rootRef}
      className="min-w-0 overflow-clip rounded-t-card border border-b-0 border-line @2xl:flex-1 @2xl:overflow-y-auto @2xl:overscroll-contain"
    >
      {hashes.failed && (
        <p role="alert" className="border-b border-line px-3 py-2 text-label text-fg-secondary">
          Open Scuttle over HTTPS or on localhost to save verdicts.
        </p>
      )}
      {files.length === 0 && <p className="px-3 py-2.5 text-label text-fg-muted">No changes</p>}
      {files.map((file) => (
        <DiffFile
          key={file.path}
          file={file}
          open={toggled.get(file.path) ?? startsOpen(file)}
          verdicts={verdicts}
          verdictsReady={verdictsReady}
          targetLine={target?.filePath === file.path ? target.line : null}
          hashes={hashes}
          tasks={tasks}
          onToggle={(open) => toggle(file.path, open)}
        />
      ))}
    </div>
  );
}
