import { Dialog } from "@base-ui/react/dialog";
import {
  DangerTriangle as DangerTriangleIcon,
  ChevronRight as ChevronRightIcon,
  ChevronUp as ChevronUpIcon,
  Monitor as MonitorIcon,
  FolderOne as FolderOneIcon,
  Home as HomeIcon,
  Search as SearchIcon,
} from "@mynaui/icons-react";
import { describeApiError, resourceValue } from "@scuttle/client-runtime";
import {
  type DirectoryEntry,
  type DirectoryListing,
  type EnvironmentBinding,
  isWorkspacePath,
  type Project,
} from "@scuttle/contracts";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { EnvironmentPicker } from "@/components/environment/EnvironmentPicker.tsx";
import { findLinked, useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { RemoteFolderPanel } from "@/components/environment/RemoteFolderPanel.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { PlaceholderRows } from "@/components/ui/SkeletonSamples.tsx";
import { createResourceCache } from "@/lib/resourceCache.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import {
  CloudInstallPanel,
  GitClonePanel,
  PROJECT_SOURCES,
  type ProjectSource,
} from "./AddProjectSources.tsx";
import { FolderRow, keepFocus } from "./FolderRow.tsx";
import { GitHubRepoPicker } from "./GitHubRepoPicker.tsx";

const LISTING_LIMIT = 100;
const HOME_KEY = "~home";

interface AddProjectDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAdded?: (project: Project) => void;
}

interface Crumb {
  readonly label: string;
  readonly path: string;
}

type Status =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "adding" }
  | { readonly kind: "error"; readonly message: string };

const IDLE: Status = { kind: "idle" };

const isPathQuery = (query: string) => query.startsWith("/") || query.startsWith("~");

const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function crumbsFor(path: string, home: string | null): ReadonlyArray<Crumb> {
  const root: Crumb =
    home !== null && (path === home || path.startsWith(`${home}/`))
      ? { label: "Home", path: home }
      : { label: "Computer", path: "/" };
  const crumbs = [root];
  let acc = root.path === "/" ? "" : root.path;
  for (const segment of path.slice(root.path.length).split("/").filter(Boolean)) {
    acc = `${acc}/${segment}`;
    crumbs.push({ label: segment, path: acc });
  }
  return crumbs;
}

function filterEntries(entries: ReadonlyArray<DirectoryEntry>, query: string) {
  const q = query.toLowerCase();
  if (q.length === 0) return entries;
  const rank = (entry: DirectoryEntry) =>
    (entry.isGitRepo ? 0 : 2) + Number(!entry.name.toLowerCase().startsWith(q));
  return entries
    .filter((entry) => entry.name.toLowerCase().includes(q))
    .sort((a, b) => rank(a) - rank(b));
}

export function AddProjectDialog({ open, onOpenChange, onAdded }: AddProjectDialogProps) {
  const { addProject, listDirectory } = useWorkspaceActions();
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);
  const [folders] = useState(() =>
    createResourceCache<DirectoryListing>({
      fetch: (key) => listDirectory(key === HOME_KEY ? undefined : key),
      describeError: (error) => describeApiError(error, "Couldn’t open this folder."),
    }),
  );
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [homePath, setHomePath] = useState<string | null>(null);
  const [knownRepos, setKnownRepos] = useState<Readonly<Record<string, boolean>>>({});
  const [status, setStatus] = useState<Status>(IDLE);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [environment, setEnvironment] = useState<EnvironmentBinding | null>(null);
  const [source, setSource] = useState<ProjectSource>("folder");
  const [linked] = useLinkedEnvironments(open);
  const remote = environment !== null;

  const rememberRepos = (entries: ReadonlyArray<DirectoryEntry>) =>
    setKnownRepos((known) => ({
      ...known,
      ...Object.fromEntries(entries.map((entry) => [entry.path, entry.isGitRepo])),
    }));

  const resetInput = () => {
    setQuery("");
    setActiveIndex(null);
    setStatus(IDLE);
  };

  const labelFor = (path: string | undefined) =>
    path === undefined ? "Home" : path === query.trim() ? path : basename(path);

  const enter = (next: DirectoryListing, path: string | undefined) => {
    setListing(next);
    if (path === undefined) setHomePath((home) => home ?? next.path);
    resetInput();
    listRef.current?.scrollTo({ top: 0 });
    rememberRepos(next.entries);
    if (knownRepos[next.path] === undefined && next.parentPath !== null) {
      folders.ensure(next.parentPath).then(
        (parent) => rememberRepos(parent.entries),
        () => undefined,
      );
    }
  };

  // A folder listed before shows at once and refreshes silently; only a new folder shows loading.
  const browse = async (path?: string) => {
    const request = ++requestRef.current;
    const key = path ?? HOME_KEY;
    const cached = resourceValue(folders.get(key));
    if (cached === undefined) setStatus({ kind: "loading" });
    else enter(cached, path);
    try {
      const next = await folders.ensure(key);
      if (request !== requestRef.current) return;
      if (cached === undefined) enter(next, path);
      else {
        setListing(next);
        rememberRepos(next.entries);
      }
    } catch {
      if (request !== requestRef.current) return;
      setStatus({ kind: "error", message: `Couldn’t open “${labelFor(path)}”.` });
    }
  };

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(null);
      void browse(listing?.path);
    }
  }, [open]);

  const resetAll = () => {
    resetInput();
    setEnvironment(null);
    setSource("folder");
  };

  const finish = (project: Project) => {
    onAdded?.(project);
    onOpenChange(false);
  };

  const chooseEnvironment = (next: EnvironmentBinding | null) => {
    requestRef.current += 1;
    setEnvironment(next);
    resetInput();
    inputRef.current?.focus();
    if (next === null && listing === null) void browse();
  };

  const add = async (path: string) => {
    if (status.kind === "adding") return;
    setStatus({ kind: "adding" });
    try {
      const project = await addProject(path, environment?.id ?? null);
      setStatus(IDLE);
      finish(project);
    } catch (error) {
      setStatus({
        kind: "error",
        message: remote
          ? describeApiError(error, `Couldn’t add “${basename(path)}”.`)
          : `Couldn’t add “${labelFor(path)}”.`,
      });
    }
  };

  const trimmed = query.trim();
  const pathMode = !remote && isPathQuery(trimmed);
  const rows = pathMode || listing === null ? [] : filterEntries(listing.entries, trimmed);
  const active = activeIndex === null ? undefined : rows[activeIndex];
  const crumbs = listing === null ? [] : crumbsFor(listing.path, homePath);
  const visibleCrumbs: ReadonlyArray<Crumb | null> =
    crumbs.length > 4 ? [...crumbs.slice(0, 1), null, ...crumbs.slice(-2)] : crumbs;
  const hiddenCrumb = crumbs.length > 4 ? crumbs[crumbs.length - 3] : undefined;

  const browsedPath = pathMode ? trimmed : (active?.path ?? listing?.path ?? null);
  const typedPath = trimmed.length > 0 ? trimmed : null;
  const remoteInvalid = remote && typedPath !== null && !isWorkspacePath(typedPath);
  const targetPath = remote ? typedPath : browsedPath;
  const localKind =
    targetPath !== null && knownRepos[targetPath] === true ? "Git repository" : "Folder";
  const targetKind = remote ? `Folder on ${environment.name}` : localKind;
  const targetName = targetPath === null ? "project" : basename(targetPath);

  const rowId = (index: number) => `${baseId}-row-${index}`;
  const moveTo = (index: number | null) => {
    setActiveIndex(index);
    if (index !== null) document.getElementById(rowId(index))?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (remote) {
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (targetPath !== null && !remoteInvalid) void add(targetPath);
      return;
    }
    if (event.key === "ArrowDown" && rows.length > 0) {
      event.preventDefault();
      moveTo(activeIndex === null ? 0 : Math.min(activeIndex + 1, rows.length - 1));
    } else if (event.key === "ArrowUp" && activeIndex !== null) {
      event.preventDefault();
      moveTo(activeIndex === 0 ? null : activeIndex - 1);
    } else if (event.key === "ArrowRight" && active !== undefined) {
      if (event.currentTarget.selectionStart !== query.length) return;
      event.preventDefault();
      void browse(active.path);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if ((event.metaKey || event.ctrlKey) && targetPath !== null) void add(targetPath);
      else if (pathMode) void browse(trimmed);
      else if (active?.isGitRepo === true) void add(active.path);
      else if (active !== undefined) void browse(active.path);
    } else if (event.key === "Backspace" && query.length === 0 && !event.repeat) {
      if (listing?.parentPath == null) return;
      event.preventDefault();
      void browse(listing.parentPath);
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      onExitComplete={resetAll}
      initialFocus={inputRef}
      className="top-[14vh] w-[min(33.75rem,calc(100vw-2rem))]"
    >
      <Dialog.Title className="sr-only">Add project</Dialog.Title>

      <div className="flex h-11 shrink-0 items-center border-b border-dialog-line px-3">
        <SegmentedControl
          label="Add a project from"
          value={source}
          options={PROJECT_SOURCES}
          onValueChange={setSource}
          className="w-full"
        />
      </div>

      {source === "connect" && <CloudInstallPanel onAdded={finish} />}
      {source === "github" && <GitHubRepoPicker onAdded={finish} />}
      {source === "git" && <GitClonePanel onAdded={finish} />}
      {source === "folder" && (
        <>
          <div className="flex h-11 shrink-0 items-center gap-2.5 px-3.5">
            <Icon
              icon={pathMode || remote ? FolderOneIcon : SearchIcon}
              className="size-[1.0625rem] shrink-0 text-fg-muted"
            />
            <input
              ref={inputRef}
              type="text"
              role={remote ? undefined : "combobox"}
              aria-label={
                remote ? `Folder path on ${environment.name}` : "Filter folders or type a path"
              }
              aria-expanded={remote ? undefined : true}
              aria-controls={remote ? undefined : `${baseId}-list`}
              aria-activedescendant={
                remote || activeIndex === null ? undefined : rowId(activeIndex)
              }
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => {
                const next = event.target.value;
                setQuery(next);
                const nextTrimmed = next.trim();
                setActiveIndex(
                  !remote && nextTrimmed.length > 0 && !isPathQuery(nextTrimmed) ? 0 : null,
                );
                if (status.kind === "error") setStatus(IDLE);
              }}
              onKeyDown={onKeyDown}
              placeholder={remote ? "/home/user/repo" : "Filter folders, or type a path…"}
              className={cn(
                "min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-fg-muted",
                (pathMode || remote) && "font-mono text-label",
              )}
            />
            <EnvironmentPicker
              value={environment}
              onValueChange={chooseEnvironment}
              linked={linked}
              onOpenSettings={() => onOpenChange(false)}
              variant="ghost"
              className="max-w-44"
            />
          </div>

          {remote ? (
            <RemoteFolderPanel
              environment={environment}
              linked={findLinked(linked, environment.id)}
              invalidPath={remoteInvalid}
            />
          ) : (
            <>
              <nav
                aria-label="Folder location"
                className="flex h-9 shrink-0 items-center gap-1 border-y border-dialog-line px-2 text-fg-muted"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Parent folder"
                  disabled={listing?.parentPath == null}
                  onMouseDown={keepFocus}
                  onClick={() => listing?.parentPath != null && void browse(listing.parentPath)}
                >
                  <Icon icon={ChevronUpIcon} />
                </Button>
                <ol className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
                  {visibleCrumbs.map((crumb, index) => {
                    const last = index === visibleCrumbs.length - 1;
                    const jump = crumb ?? hiddenCrumb;
                    return (
                      <li key={crumb?.path ?? "more"} className="flex min-w-0 items-center gap-0.5">
                        {index > 0 && (
                          <Icon
                            icon={ChevronRightIcon}
                            className="size-[0.8125rem] shrink-0 text-fg-faint"
                          />
                        )}
                        <button
                          type="button"
                          tabIndex={0}
                          title={jump?.label}
                          aria-current={last ? "location" : undefined}
                          onMouseDown={keepFocus}
                          onClick={() => jump !== undefined && !last && void browse(jump.path)}
                          className={cn(
                            "flex h-6 min-w-0 items-center gap-1.5 rounded-chip px-1.5 text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
                            last
                              ? "font-medium text-fg"
                              : "text-fg-muted hover:bg-(--wash) hover:text-fg",
                          )}
                        >
                          {index === 0 && crumb !== null && (
                            <Icon
                              icon={crumb.label === "Home" ? HomeIcon : MonitorIcon}
                              className="size-[0.9375rem] shrink-0"
                            />
                          )}
                          <span className="truncate">{crumb?.label ?? "…"}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </nav>

              <div
                ref={listRef}
                id={`${baseId}-list`}
                role="listbox"
                aria-label="Folders"
                aria-busy={listing === null && status.kind === "loading"}
                className="relative h-72 shrink-0 overflow-y-auto overscroll-contain p-1.5"
              >
                {pathMode ? (
                  <div
                    role="option"
                    aria-selected
                    onMouseDown={keepFocus}
                    onClick={() => void browse(trimmed)}
                    className="flex h-8 cursor-pointer items-center gap-2.5 rounded-chip bg-selected px-2"
                  >
                    <Icon
                      icon={FolderOneIcon}
                      className="size-[1.0625rem] shrink-0 text-fg-muted"
                    />
                    <span className="shrink-0 text-body text-fg-secondary">Go to</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-label text-fg">
                      {trimmed}
                    </span>
                    <kbd className="shrink-0 font-mono text-[0.6875rem] text-fg-faint">↵</kbd>
                  </div>
                ) : listing === null ? (
                  status.kind !== "error" && <PlaceholderRows count={8} />
                ) : (
                  rows.map((entry, index) => (
                    <FolderRow
                      key={entry.path}
                      id={rowId(index)}
                      entry={entry}
                      active={index === activeIndex}
                      adding={status.kind === "adding"}
                      onSelect={() => setActiveIndex(index)}
                      onEnter={() => void browse(entry.path)}
                      onAdd={() => void add(entry.path)}
                    />
                  ))
                )}
                {!pathMode && listing !== null && rows.length === 0 && (
                  <p className="grid h-full place-items-center px-6 text-center text-label text-fg-muted">
                    {trimmed.length > 0
                      ? `No folders match “${trimmed}”.`
                      : `${basename(listing.path)} has no folders inside.`}
                  </p>
                )}
                {!pathMode && listing !== null && listing.entries.length >= LISTING_LIMIT && (
                  <p className="px-2 pt-2 pb-1 text-meta text-fg-faint">
                    Showing the first {LISTING_LIMIT} folders. Type a path to jump elsewhere.
                  </p>
                )}
              </div>
            </>
          )}

          <footer className="flex h-14 shrink-0 items-center gap-3 border-t border-dialog-line px-3.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              {status.kind === "error" ? (
                <p
                  role="alert"
                  className="flex min-w-0 flex-1 items-center gap-2 text-label text-danger"
                >
                  <Icon icon={DangerTriangleIcon} className="size-[0.9375rem] shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{status.message}</span>
                </p>
              ) : targetPath !== null ? (
                <>
                  <Identicon name={targetName} size="md" className="shrink-0" />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-body font-medium text-fg">{targetName}</span>
                    <span className="truncate text-meta text-fg-muted">{targetKind}</span>
                  </span>
                </>
              ) : null}
            </div>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={targetPath === null || remoteInvalid || status.kind === "adding"}
              onClick={() => targetPath !== null && void add(targetPath)}
              className="shrink-0"
            >
              {status.kind === "adding" && <DotSpinner variant="working" label="Adding" />}
              Add project
            </Button>
          </footer>
        </>
      )}
    </DialogShell>
  );
}
