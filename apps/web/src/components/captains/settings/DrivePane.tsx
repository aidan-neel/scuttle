import type { CaptainFacet, DriveEntry, DriveFileContent, ProviderKind } from "@scuttle/contracts";
import type { DriveRevisionId } from "@scuttle/shared/ids";
import {
  Check as CheckIcon,
  ClockCircle as ClockCircleIcon,
  Copy as CopyIcon,
  Plus as PlusIcon,
} from "@mynaui/icons-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ToolbarSearch } from "@/components/ui/ToolbarSearch.tsx";
import { DriveEditor, type DriveEditorView } from "./DriveEditor.tsx";
import { DriveHistory } from "./DriveHistory.tsx";
import type { DriveHistoryEntry } from "./driveModel.ts";
import { DriveTree, NewFileRow } from "./DriveTree.tsx";
import { useDiscardGuard } from "./useDiscardGuard.tsx";

const COPIED_MS = 1600;

export interface DrivePaneData {
  readonly entries: ReadonlyArray<DriveEntry>;
  readonly path: string | null;
  /** The open file, or null while it loads. */
  readonly file: DriveFileContent | null;
  /** Set when the open file could not be read. */
  readonly onRetryFile?: (() => void) | undefined;
  /** Newest first, for the whole Drive or only the open file. */
  readonly revisions: ReadonlyArray<DriveHistoryEntry>;
  /** The harnesses on this machine that read the open file. */
  readonly readers: ReadonlyArray<ProviderKind>;
  readonly onPathChange: (path: string) => void;
  readonly onSave: (path: string, content: string) => Promise<unknown>;
  readonly onAdd: (path: string) => Promise<unknown>;
  readonly onRestore: (id: DriveRevisionId, path: string) => Promise<unknown>;
  /** The open file's text as it was at a revision. */
  readonly onPreview: (id: DriveRevisionId, path: string) => Promise<string>;
}

export interface DrivePaneProps extends DrivePaneData {
  readonly captain: Pick<CaptainFacet, "name" | "avatar" | "drivePath">;
  /** Draws the title bar around the pane's own tools. */
  readonly renderHeader: (tools: ReactNode) => ReactNode;
  readonly onDirtyChange?: (dirty: boolean) => void;
}

interface Preview {
  readonly path: string;
  readonly id: DriveRevisionId;
  readonly text: string | null;
}

export function DrivePane({
  captain,
  entries,
  path,
  file,
  onRetryFile,
  revisions,
  readers,
  onPathChange,
  onSave,
  onAdd,
  onRestore,
  onPreview,
  renderHeader,
  onDirtyChange,
}: DrivePaneProps) {
  const historyId = useId();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [edit, setEdit] = useState<{ readonly path: string; readonly draft: string } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = file !== null && file.path === path ? file.content : null;
  const previewed = preview !== null && preview.path === path ? preview : null;
  const shown = previewed === null ? current : previewed.text;
  const draft = edit !== null && edit.path === path ? edit.draft : null;
  const dirty = draft !== null && draft !== shown;
  const { guard, dialog } = useDiscardGuard(dirty);
  const fileRevisions = revisions.filter(
    ({ changedPaths }) => path !== null && changedPaths.includes(path),
  );

  const putDraft = (next: string | null) => {
    setEdit(next === null || path === null ? null : { path, draft: next });
    onDirtyChange?.(next !== null && next !== shown);
  };

  const settle = async (work: () => Promise<unknown>, failure: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setBusy(false);
      return true;
    } catch {
      setError(failure);
      setBusy(false);
      return false;
    }
  };

  const open = (next: string) => {
    putDraft(null);
    setPreview(null);
    setError(null);
    onPathChange(next);
  };

  const add = async (next: string) => {
    setAdding(false);
    if (await settle(() => onAdd(next), "Couldn't add file")) open(next);
  };

  const save = async () => {
    if (path === null || draft === null) return;
    if (!(await settle(() => onSave(path, draft), "Couldn't save"))) return;
    putDraft(null);
    setPreview(null);
  };

  const showRevision = async (id: DriveRevisionId) => {
    if (path === null) return;
    putDraft(null);
    setError(null);
    if (previewed?.id === id || fileRevisions[0]?.id === id) {
      setPreview(previewed?.id === id || current === null ? null : { path, id, text: current });
      return;
    }
    setPreview({ path, id, text: null });
    try {
      const text = await onPreview(id, path);
      setPreview((now) => (now?.id === id && now.path === path ? { path, id, text } : now));
    } catch {
      setPreview((now) => (now?.id === id ? null : now));
      setError("Couldn't open version");
    }
  };

  const restore = async (id: DriveRevisionId) => {
    if (path === null) return;
    if (await settle(() => onRestore(id, path), "Couldn't restore")) setPreview(null);
  };

  if (path === null)
    return (
      <>
        {renderHeader(<span className="flex-1" />)}
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 pb-12">
          <svg
            aria-hidden="true"
            width="88"
            height="76"
            viewBox="0 0 88 76"
            className="text-[#48bcca] dark:text-[#63d9e4]"
            fill="currentColor"
            stroke="currentColor"
            strokeLinejoin="round"
          >
            <path fillOpacity=".12" d="M9 60V21Q9 16 14 16H34L42 24H74Q79 24 79 29V60Z" />
            <g transform="rotate(9 50 26)">
              <rect x="30" y="6" width="39" height="43" rx="4" fill="var(--color-panel)" />
              <path d="M37 15H58M37 21H53" />
            </g>
            <path
              d="M5 37Q4 31 10 31H78Q84 31 83 37L78 61Q77 67 70 67H18Q11 67 10 61Z"
              fill="var(--color-panel)"
            />
            <path
              d="M5 37Q4 31 10 31H78Q84 31 83 37L78 61Q77 67 70 67H18Q11 67 10 61Z"
              fillOpacity=".36"
            />
            <path
              d="M38 44V51M50 44V51"
              stroke="var(--color-fg)"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
          </svg>
          <h2 className="text-xl font-medium text-fg">No files yet</h2>
          {adding ? (
            <div className="w-60">
              <NewFileRow
                entries={entries}
                onAdd={(next) => void add(next)}
                onCancel={() => setAdding(false)}
              />
            </div>
          ) : (
            <Button variant="primary" disabled={busy} onClick={() => setAdding(true)}>
              <Icon icon={PlusIcon} />
              New file
            </Button>
          )}
          {error && (
            <p role="alert" className="text-label text-danger">
              {error}
            </p>
          )}
        </div>
      </>
    );

  const view: DriveEditorView =
    draft !== null
      ? { kind: "edit", draft, canSave: draft !== current }
      : shown === null
        ? onRetryFile === undefined || previewed !== null
          ? { kind: "loading" }
          : { kind: "failed", onRetry: onRetryFile }
        : { kind: "read", text: shown };

  return (
    <>
      {renderHeader(
        <>
          <span
            title={captain.drivePath}
            className="type-mono-label min-w-0 truncate text-fg-muted @max-[24rem]/pane:hidden"
          >
            {captain.drivePath}
          </span>
          <CopyPathButton path={captain.drivePath} />
          <span className="flex-1" />
          <div
            className="flex items-center gap-2.5"
            onKeyDown={(event) => {
              if (event.key === "Escape" && event.target instanceof HTMLInputElement) {
                event.stopPropagation();
              }
            }}
          >
            <ToolbarSearch label="Search files" value={query} onChange={setQuery} />
            <Button
              variant="ghost"
              size="icon"
              aria-label="History"
              aria-controls={historyId}
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen(!historyOpen)}
              className="aria-expanded:bg-selected aria-expanded:text-fg @min-[46rem]/pane:hidden"
            >
              <Icon icon={ClockCircleIcon} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="New file"
              onClick={() => guard(() => setAdding(true))}
            >
              <Icon icon={PlusIcon} />
            </Button>
          </div>
        </>,
      )}
      <div className="relative flex min-h-0 flex-1 @max-[37rem]/pane:flex-col">
        <DriveTree
          entries={entries}
          path={path}
          query={query}
          adding={adding}
          onSelect={(next) => next !== path && guard(() => open(next))}
          onAdd={(next) => void add(next)}
          onCancelAdd={() => setAdding(false)}
        />
        <DriveEditor
          key={path}
          path={path}
          view={view}
          readers={readers}
          saving={busy}
          error={error}
          onEdit={() => putDraft(shown)}
          onDraft={putDraft}
          onCancel={() => putDraft(null)}
          onEscape={() => guard(() => putDraft(null))}
          onSave={() => void save()}
        />
        <DriveHistory
          id={historyId}
          captain={captain}
          revisions={fileRevisions}
          selectedId={previewed?.id ?? null}
          restoring={busy}
          openWhenNarrow={historyOpen}
          onSelect={(id) => guard(() => void showRevision(id))}
          onRestore={(id) => guard(() => void restore(id))}
        />
      </div>
      {dialog}
    </>
  );
}

function CopyPathButton({ path }: { readonly path: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={copied ? "Copied" : "Copy path"}
      onClick={() => void copy()}
      className="size-6.5"
    >
      <Icon icon={copied ? CheckIcon : CopyIcon} className="size-3.75" />
    </Button>
  );
}
