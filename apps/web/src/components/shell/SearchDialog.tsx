import { threadDestination } from "@/lib/workspaceScope.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Message as MessageIcon, Search as SearchIcon, X as XIcon } from "@mynaui/icons-react";
import type { Agent, Project, Thread, ThreadSearchMatch } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { ProjectMark } from "@/components/ui/ProjectMark.tsx";
import { SearchInitialSkeleton, SearchMessagesSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { useEditorReturnFocus } from "@/lib/editorReturnFocus.ts";
import { formatRelativeAge } from "@/lib/format.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { withLinkedOrchestrators, useUnifiedAgents } from "@/lib/useFleetThreads.ts";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { focusComposerWhenNavigated } from "./composerIds.ts";
import { messageDestination } from "./searchDestination.ts";
import { SearchMessagePreview } from "./SearchMessagePreview.tsx";
import { matchSearchPages, SEARCH_TOOLS, type SearchPage, stepInToolGrid } from "./searchPages.ts";
import { SearchPageRows, SearchToolGrid } from "./SearchPageGroups.tsx";
import { ResultGroup, ResultRow } from "./SearchResultRow.tsx";
import { useOpenSearchPage } from "./useOpenSearchPage.ts";

const DEFAULT_AGENT_LIMIT = 5;
const DEFAULT_PROJECT_LIMIT = 8;
const THREAD_LIMIT = 12;
const MESSAGE_LIMIT = 12;
const MESSAGE_SEARCH_DEBOUNCE_MS = 90;
const MESSAGE_CACHE_MAX = 32;

const threadSearchCache = new WeakMap<Thread, string>();
const agentSearchCache = new WeakMap<Agent, string>();
const projectSearchCache = new WeakMap<Project, string>();
const messageSearchCache = new Map<string, ReadonlyArray<ThreadSearchMatch>>();

function writeMessageCache(key: string, matches: ReadonlyArray<ThreadSearchMatch>): void {
  if (messageSearchCache.has(key)) messageSearchCache.delete(key);
  messageSearchCache.set(key, matches);
  if (messageSearchCache.size > MESSAGE_CACHE_MAX) {
    const oldest = messageSearchCache.keys().next().value;
    if (oldest !== undefined) messageSearchCache.delete(oldest);
  }
}

function getCachedHaystack<T extends object>(
  cache: WeakMap<T, string>,
  item: T,
  build: (item: T) => string,
): string {
  const cached = cache.get(item);
  if (cached !== undefined) return cached;
  const computed = build(item).toLowerCase();
  cache.set(item, computed);
  return computed;
}

/** A thread's title already shows in its own row, so it is not repeated as a message row. */
function messagesOutsideThreadRows(
  matches: ReadonlyArray<ThreadSearchMatch>,
  threads: ReadonlyArray<Thread>,
): ReadonlyArray<ThreadSearchMatch> {
  const shown = new Set(threads.map((thread) => thread.id));
  return matches.filter((match) => match.role !== "title" || !shown.has(match.threadId));
}

interface SearchDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type Result =
  | { readonly kind: "page"; readonly page: SearchPage }
  | { readonly kind: "agent"; readonly agent: Agent }
  | { readonly kind: "thread"; readonly thread: Thread }
  | { readonly kind: "message"; readonly match: ThreadSearchMatch }
  | { readonly kind: "project"; readonly project: Project };

export function SearchDialog({ open, onOpenChange }: SearchDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocus = useEditorReturnFocus(open);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      initialFocus={inputRef}
      popupRef={returnFocus.popupRef}
      finalFocus={returnFocus.finalFocus}
      className="top-[14vh] w-[min(36rem,calc(100vw-2rem))]"
    >
      <SearchDialogContent inputRef={inputRef} onOpenChange={onOpenChange} />
    </DialogShell>
  );
}

function SearchDialogContent({
  inputRef,
  onOpenChange,
}: {
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const workspaceLoading = useWorkspaceSelector((s) => s.loading);
  const workspaceAgents = useWorkspaceSelector((s) => s.agents);
  const agents = withLinkedOrchestrators(workspaceAgents, useUnifiedAgents().rows);
  const projects = useWorkspaceSelector((s) => s.projects);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const { selectProject } = useWorkspaceActions();
  const navigate = useNavigate();
  const pages = useOpenSearchPage();
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [messageResult, setMessageResult] = useState<{
    readonly query: string;
    readonly matches: ReadonlyArray<ThreadSearchMatch>;
  } | null>(null);
  const [searching, setSearching] = useState(false);

  const trimmed = query.trim();
  const q = trimmed.toLowerCase();

  useEffect(() => {
    if (trimmed.length < 2) {
      if (messageResult === null && !searching) return;
      setMessageResult(null);
      setSearching(false);
      return;
    }
    const cached = messageSearchCache.get(q);
    if (cached !== undefined) {
      setMessageResult({ query: q, matches: cached });
    }
    let cancelled = false;
    setSearching(cached === undefined);
    const timer = window.setTimeout(() => {
      void getPlatformApi()
        .then((api) => api.searchThreads(trimmed, { limit: MESSAGE_LIMIT }))
        .then((res) => {
          writeMessageCache(q, res.matches);
          if (!cancelled) {
            setMessageResult({ query: q, matches: res.matches });
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            if (cached === undefined) setMessageResult({ query: q, matches: [] });
            setSearching(false);
          }
        });
    }, MESSAGE_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, q]);

  const matchedPages = matchSearchPages(q).filter(pages.canOpen);
  const tools = q.length === 0 ? SEARCH_TOOLS.filter(pages.canOpen) : [];
  const matchedAgents =
    q.length === 0
      ? agents.slice(0, DEFAULT_AGENT_LIMIT)
      : agents.filter((a) =>
          getCachedHaystack(
            agentSearchCache,
            a,
            (item) => `${item.name}\0${item.purpose}\0${item.projectName}`,
          ).includes(q),
        );
  const matchedThreads: Thread[] = [];
  for (const t of threads) {
    if (agentThreadIds.has(t.id)) continue;
    if (
      q.length === 0 ||
      getCachedHaystack(
        threadSearchCache,
        t,
        (item) => `${item.title}\0${item.projectName}\0${item.branch}`,
      ).includes(q)
    ) {
      matchedThreads.push(t);
      if (matchedThreads.length >= THREAD_LIMIT) break;
    }
  }
  const filteredMessages =
    trimmed.length >= 2 && messageResult?.query === q
      ? messagesOutsideThreadRows(messageResult.matches, matchedThreads)
      : [];
  const matchedProjects: Project[] = [];
  if (q.length === 0) {
    matchedProjects.push(...projects.slice(0, DEFAULT_PROJECT_LIMIT));
  } else {
    for (const p of projects) {
      if (
        getCachedHaystack(projectSearchCache, p, (item) => `${item.name}\0${item.path}`).includes(q)
      ) {
        matchedProjects.push(p);
        if (matchedProjects.length >= DEFAULT_PROJECT_LIMIT) break;
      }
    }
  }
  const showInitialSkeleton =
    workspaceLoading && agents.length === 0 && threads.length === 0 && projects.length === 0;
  const showMessageSkeleton = trimmed.length >= 2 && searching && filteredMessages.length === 0;
  const results: ReadonlyArray<Result> = [
    ...matchedPages.map((page): Result => ({ kind: "page", page })),
    ...matchedAgents.map((agent): Result => ({ kind: "agent", agent })),
    ...tools.map((page): Result => ({ kind: "page", page })),
    ...matchedThreads.map((thread): Result => ({ kind: "thread", thread })),
    ...filteredMessages.map((match): Result => ({ kind: "message", match })),
    ...matchedProjects.map((project): Result => ({ kind: "project", project })),
  ];
  const active = Math.min(activeIndex, Math.max(0, results.length - 1));
  const agentOffset = matchedPages.length;
  const toolOffset = agentOffset + matchedAgents.length;
  const threadOffset = toolOffset + tools.length;
  const messageOffset = threadOffset + matchedThreads.length;
  const projectOffset = messageOffset + filteredMessages.length;

  const rowId = (index: number) => `${baseId}-row-${index}`;
  const rowProps = (index: number) => ({
    id: rowId(index),
    active: index === active,
    onHover: () => setActiveIndex(index),
  });
  const moveTo = (index: number) => {
    setActiveIndex(index);
    document.getElementById(rowId(index))?.scrollIntoView({ block: "nearest" });
  };

  const agentByPrimaryThread = new Map(workspaceAgents.map((a) => [a.primaryThreadId, a] as const));

  const choose = (result: Result) => {
    onOpenChange(false);
    if (result.kind === "page") {
      pages.open(result.page);
    } else if (result.kind === "agent") {
      void navigate({ to: "/bots/$agentId", params: { agentId: result.agent.id } });
    } else if (result.kind === "thread") {
      void navigate(threadDestination(result.thread));
    } else if (result.kind === "message") {
      const owningAgent = agentByPrimaryThread.get(result.match.threadId);
      void navigate(messageDestination(result.match, owningAgent?.id));
    } else {
      selectProject(result.project.id);
      void focusComposerWhenNavigated(navigate(NEW_THREAD_LOCATION));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    const inGrid = stepInToolGrid(event.key, active, { start: toolOffset, count: tools.length });
    if (inGrid !== null) {
      event.preventDefault();
      moveTo((inGrid + results.length) % results.length);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveTo((active + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveTo((active - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const result = results[active];
      if (result !== undefined) choose(result);
    }
  };

  return (
    <>
      <Dialog.Title className="sr-only">Search</Dialog.Title>
      <div className="shrink-0 p-2 pb-1">
        <div className="flex h-11 items-center gap-2.5 rounded-[0.75rem] bg-composer px-3">
          <Icon icon={SearchIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search agents, threads, messages, and projects"
            aria-expanded
            aria-controls={`${baseId}-list`}
            aria-activedescendant={results.length > 0 ? rowId(active) : undefined}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search"
            className="min-w-0 flex-1 bg-transparent text-[0.9375rem] text-fg outline-none placeholder:text-fg-muted"
          />
          {searching && <DotSpinner variant="loading" label="Searching messages" />}
          {query.length > 0 && (
            <button
              type="button"
              tabIndex={0}
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
            >
              <Icon icon={XIcon} className="size-3.5" />
            </button>
          )}
          <kbd className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
            Esc
          </kbd>
        </div>
      </div>

      <div
        id={`${baseId}-list`}
        role="listbox"
        aria-label="Results"
        aria-busy={showInitialSkeleton || showMessageSkeleton}
        className="max-h-[min(24rem,calc(100dvh-16rem))] overflow-y-auto overscroll-contain p-2 pt-1"
      >
        {showInitialSkeleton ? (
          <SearchInitialSkeleton />
        ) : (
          <>
            <SearchPageRows
              pages={matchedPages}
              offset={0}
              rowProps={rowProps}
              onChoose={(page) => choose({ kind: "page", page })}
            />

            {matchedAgents.length > 0 && (
              <ResultGroup label="Agents" spaced={agentOffset > 0}>
                {matchedAgents.map((agent, index) => (
                  <ResultRow
                    key={agent.id}
                    {...rowProps(agentOffset + index)}
                    onChoose={() => choose({ kind: "agent", agent })}
                  >
                    <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
                      {agent.name}
                    </span>
                    <span className="shrink-0 truncate text-meta text-fg-muted">
                      {agent.projectName}
                    </span>
                  </ResultRow>
                ))}
              </ResultGroup>
            )}

            <SearchToolGrid
              pages={tools}
              offset={toolOffset}
              rowProps={rowProps}
              onChoose={(page) => choose({ kind: "page", page })}
            />

            {matchedThreads.length > 0 && (
              <ResultGroup label="Threads" spaced={threadOffset > 0}>
                {matchedThreads.map((thread, index) => (
                  <ResultRow
                    key={thread.id}
                    {...rowProps(threadOffset + index)}
                    onChoose={() => choose({ kind: "thread", thread })}
                  >
                    <Icon icon={MessageIcon} className="size-4 shrink-0 text-fg-muted" />
                    <span className="min-w-0 flex-1 truncate text-body text-fg">
                      {thread.title}
                    </span>
                    <span className="shrink-0 text-meta text-fg-faint tabular-nums">
                      {formatRelativeAge(thread.updatedAt)}
                    </span>
                    <span className="max-w-28 shrink-0 truncate text-meta text-fg-muted">
                      {thread.projectName}
                    </span>
                  </ResultRow>
                ))}
              </ResultGroup>
            )}

            {(filteredMessages.length > 0 || showMessageSkeleton) && (
              <ResultGroup label="Messages" spaced={messageOffset > 0}>
                {showMessageSkeleton ? (
                  <SearchMessagesSkeleton />
                ) : (
                  filteredMessages.map((match, index) => (
                    <ResultRow
                      key={`${match.threadId}-${match.turnId ?? "title"}`}
                      {...rowProps(messageOffset + index)}
                      tall
                      onChoose={() => choose({ kind: "message", match })}
                    >
                      <Identicon name={match.projectName} size="sm" />
                      <SearchMessagePreview
                        match={match}
                        query={trimmed}
                        botName={agentByPrimaryThread.get(match.threadId)?.name}
                      />
                      <BrandLogo brand={match.providerKind} className="size-[0.8125rem] shrink-0" />
                      <span className="w-8 shrink-0 text-right text-meta text-fg-muted tabular-nums">
                        {formatRelativeAge(match.matchedAt)}
                      </span>
                    </ResultRow>
                  ))
                )}
              </ResultGroup>
            )}

            {matchedProjects.length > 0 && (
              <ResultGroup label="Projects" spaced={projectOffset > 0}>
                {matchedProjects.map((project, index) => (
                  <ResultRow
                    key={project.id}
                    {...rowProps(projectOffset + index)}
                    onChoose={() => choose({ kind: "project", project })}
                  >
                    <ProjectMark project={project} />
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
                      {project.name}
                    </span>
                    {project.isGitRepo && (
                      <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-meta text-fg-muted">
                        {project.defaultBranch}
                      </span>
                    )}
                  </ResultRow>
                ))}
              </ResultGroup>
            )}

            {results.length === 0 && !searching && (
              <p className="px-6 py-8 text-center text-label text-fg-muted">
                {q.length > 0
                  ? `Nothing matches “${trimmed}”.`
                  : "No agents, threads, or projects yet."}
              </p>
            )}
          </>
        )}
      </div>
      <div className="flex h-10 shrink-0 items-center gap-4 px-3.5 text-meta text-fg-faint select-none">
        <span className="inline-flex items-center gap-1.5">
          <kbd className="rounded-chip bg-fg/6 px-1 font-mono text-[0.6875rem] text-fg-muted">
            ↑↓
          </kbd>
          Navigate
        </span>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="rounded-chip bg-fg/6 px-1 font-mono text-[0.6875rem] text-fg-muted">
            ↵
          </kbd>
          Open
        </span>
        <span className="inline-flex items-center gap-1.5">
          <kbd className="rounded-chip bg-fg/6 px-1 font-mono text-[0.6875rem] text-fg-muted">
            Esc
          </kbd>
          Close
        </span>
      </div>
    </>
  );
}
