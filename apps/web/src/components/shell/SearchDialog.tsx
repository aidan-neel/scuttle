import { Dialog } from "@base-ui/react/dialog";
import { Search as SearchIcon } from "@mynaui/icons-react";
import type { Agent, Project, Thread, ThreadSearchMatch } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { DialogShell } from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Identicon } from "@/components/ui/Identicon.tsx";
import { SearchInitialSkeleton, SearchMessagesSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";

const DEFAULT_AGENT_LIMIT = 8;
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

interface SearchDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

type Result =
  | { readonly kind: "agent"; readonly agent: Agent }
  | { readonly kind: "thread"; readonly thread: Thread }
  | { readonly kind: "message"; readonly match: ThreadSearchMatch }
  | { readonly kind: "project"; readonly project: Project };

export function SearchDialog({ open, onOpenChange }: SearchDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      initialFocus={inputRef}
      className="top-[14vh] w-[min(36rem,calc(100vw-2rem))]"
    >
      <SearchDialogContent inputRef={inputRef} onOpenChange={onOpenChange} />
    </DialogShell>
  );
}

function HighlightText({ text, query }: { readonly text: string; readonly query: string }) {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 4);
  if (terms.length === 0) return <>{text}</>;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="rounded-[2px] bg-primary/18 px-0.5 font-medium text-fg">
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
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
  const agents = useWorkspaceSelector((s) => s.agents);
  const projects = useWorkspaceSelector((s) => s.projects);
  const threads = useWorkspaceSelector((s) => s.threads);
  const agentThreadIds = useWorkspaceSelector((s) => s.agentThreadIds);
  const { selectProject } = useWorkspaceActions();
  const navigate = useNavigate();
  const baseId = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [messageMatches, setMessageMatches] = useState<ReadonlyArray<ThreadSearchMatch>>([]);
  const [searching, setSearching] = useState(false);

  const trimmed = query.trim();
  const q = trimmed.toLowerCase();

  useEffect(() => {
    if (trimmed.length < 2) {
      setMessageMatches([]);
      setSearching(false);
      return;
    }
    const cached = messageSearchCache.get(q);
    if (cached !== undefined) {
      setMessageMatches(cached);
    }
    let cancelled = false;
    setSearching(cached === undefined);
    const timer = window.setTimeout(() => {
      void getPlatformApi()
        .then((api) => api.searchThreads(trimmed, { limit: MESSAGE_LIMIT }))
        .then((res) => {
          writeMessageCache(q, res.matches);
          if (!cancelled) {
            setMessageMatches(res.matches);
            setSearching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            if (cached === undefined) setMessageMatches([]);
            setSearching(false);
          }
        });
    }, MESSAGE_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, q]);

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
  const matchedThreadIds = new Set(matchedThreads.map((t) => t.id));
  const filteredMessages =
    trimmed.length >= 2
      ? messageMatches.filter((m) => m.role !== "title" || !matchedThreadIds.has(m.threadId))
      : [];
  const matchedProjects =
    q.length === 0
      ? projects.slice(0, DEFAULT_PROJECT_LIMIT)
      : projects.filter((p) =>
          getCachedHaystack(projectSearchCache, p, (item) => `${item.name}\0${item.path}`).includes(
            q,
          ),
        );
  const showInitialSkeleton =
    workspaceLoading && agents.length === 0 && threads.length === 0 && projects.length === 0;
  const showMessageSkeleton = trimmed.length >= 2 && searching && filteredMessages.length === 0;
  const results: ReadonlyArray<Result> = [
    ...matchedAgents.map((agent): Result => ({ kind: "agent", agent })),
    ...matchedThreads.map((thread): Result => ({ kind: "thread", thread })),
    ...filteredMessages.map((match): Result => ({ kind: "message", match })),
    ...matchedProjects.map((project): Result => ({ kind: "project", project })),
  ];
  const active = Math.min(activeIndex, Math.max(0, results.length - 1));
  const threadOffset = matchedAgents.length;
  const messageOffset = threadOffset + matchedThreads.length;
  const projectOffset = messageOffset + filteredMessages.length;

  const rowId = (index: number) => `${baseId}-row-${index}`;
  const moveTo = (index: number) => {
    setActiveIndex(index);
    document.getElementById(rowId(index))?.scrollIntoView({ block: "nearest" });
  };

  const agentByPrimaryThread = new Map(agents.map((a) => [a.primaryThreadId, a] as const));

  const choose = (result: Result) => {
    onOpenChange(false);
    if (result.kind === "agent") {
      void navigate({ to: "/bots/$agentId", params: { agentId: result.agent.id } });
    } else if (result.kind === "thread") {
      void navigate({ to: "/threads/$threadId", params: { threadId: result.thread.id } });
    } else if (result.kind === "message") {
      const owningAgent = agentByPrimaryThread.get(result.match.threadId);
      if (owningAgent) {
        void navigate({ to: "/bots/$agentId", params: { agentId: owningAgent.id } });
      } else {
        void navigate({ to: "/threads/$threadId", params: { threadId: result.match.threadId } });
      }
    } else {
      selectProject(result.project.id);
      void navigate(NEW_THREAD_LOCATION);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (results.length === 0) return;
    if (event.key === "ArrowDown") {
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
      <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-dialog-line px-3.5">
        <Icon icon={SearchIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="Search bots, threads, messages, and projects"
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
          placeholder="Search threads, messages, bots, and projects…"
          className="min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-fg-muted"
        />
        {searching && <DotSpinner variant="loading" label="Searching messages" />}
        <kbd className="shrink-0 rounded-chip bg-fg/6 px-1.5 py-0.5 font-mono text-[0.6875rem] text-fg-muted">
          ESC
        </kbd>
      </div>

      <div
        id={`${baseId}-list`}
        role="listbox"
        aria-label="Results"
        aria-busy={showInitialSkeleton || showMessageSkeleton}
        className="max-h-[min(24rem,calc(100dvh-16rem))] overflow-y-auto overscroll-contain p-1.5"
      >
        {showInitialSkeleton ? (
          <SearchInitialSkeleton />
        ) : (
          <>
            {matchedAgents.length > 0 && (
              <div role="group" aria-label="Bots">
                <div className="flex h-7 items-center px-2 text-meta font-medium text-fg-muted">
                  Bots
                </div>
                {matchedAgents.map((agent, index) => (
                  <ResultRow
                    key={agent.id}
                    id={rowId(index)}
                    active={index === active}
                    onHover={() => setActiveIndex(index)}
                    onChoose={() => choose({ kind: "agent", agent })}
                  >
                    <Identicon name={agent.name} style={agent.identiconStyle} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-body font-medium text-fg">
                      {agent.name}
                    </span>
                    <span className="shrink-0 truncate text-meta text-fg-muted">
                      {agent.projectName}
                    </span>
                  </ResultRow>
                ))}
              </div>
            )}

            {matchedThreads.length > 0 && (
              <div
                role="group"
                aria-label="Threads"
                className={cn(matchedAgents.length > 0 && "mt-1.5")}
              >
                <div className="flex h-7 items-center px-2 text-meta font-medium text-fg-muted">
                  Threads
                </div>
                {matchedThreads.map((thread, index) => (
                  <ResultRow
                    key={thread.id}
                    id={rowId(threadOffset + index)}
                    active={threadOffset + index === active}
                    onHover={() => setActiveIndex(threadOffset + index)}
                    onChoose={() => choose({ kind: "thread", thread })}
                  >
                    <Identicon name={thread.projectName} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-body text-fg">
                      {thread.title}
                    </span>
                    <BrandLogo
                      brand={thread.modelSelection.providerKind}
                      className="size-[0.8125rem] shrink-0"
                    />
                    <span className="w-8 shrink-0 text-right text-meta text-fg-muted tabular-nums">
                      {formatRelativeAge(thread.updatedAt)}
                    </span>
                  </ResultRow>
                ))}
              </div>
            )}

            {(filteredMessages.length > 0 || showMessageSkeleton) && (
              <div role="group" aria-label="Messages" className={cn(messageOffset > 0 && "mt-1.5")}>
                <div className="flex h-7 items-center px-2 text-meta font-medium text-fg-muted">
                  Messages
                </div>
                {showMessageSkeleton ? (
                  <SearchMessagesSkeleton />
                ) : (
                  filteredMessages.map((match, index) => (
                    <ResultRow
                      key={`${match.threadId}-${match.turnId ?? "title"}`}
                      id={rowId(messageOffset + index)}
                      active={messageOffset + index === active}
                      tall
                      onHover={() => setActiveIndex(messageOffset + index)}
                      onChoose={() => choose({ kind: "message", match })}
                    >
                      <Identicon name={match.projectName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="min-w-0 truncate text-label font-medium text-fg">
                            {match.threadTitle}
                          </span>
                          <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 text-[0.6875rem] leading-4 text-fg-muted">
                            {match.role === "user"
                              ? "You"
                              : match.role === "assistant"
                                ? "Assistant"
                                : "Thread"}
                          </span>
                        </div>
                        <p className="truncate text-meta text-fg-muted">
                          <HighlightText text={match.snippet} query={trimmed} />
                        </p>
                      </div>
                      <BrandLogo brand={match.providerKind} className="size-[0.8125rem] shrink-0" />
                      <span className="w-8 shrink-0 text-right text-meta text-fg-muted tabular-nums">
                        {formatRelativeAge(match.matchedAt)}
                      </span>
                    </ResultRow>
                  ))
                )}
              </div>
            )}

            {matchedProjects.length > 0 && (
              <div role="group" aria-label="Projects" className={cn(projectOffset > 0 && "mt-1.5")}>
                <div className="flex h-7 items-center px-2 text-meta font-medium text-fg-muted">
                  Projects
                </div>
                {matchedProjects.map((project, index) => (
                  <ResultRow
                    key={project.id}
                    id={rowId(projectOffset + index)}
                    active={projectOffset + index === active}
                    onHover={() => setActiveIndex(projectOffset + index)}
                    onChoose={() => choose({ kind: "project", project })}
                  >
                    <Identicon name={project.name} size="sm" />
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
              </div>
            )}

            {results.length === 0 && !searching && (
              <p className="px-6 py-8 text-center text-label text-fg-muted">
                {q.length > 0
                  ? `Nothing matches “${trimmed}”.`
                  : "No bots, threads, or projects yet."}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}

interface ResultRowProps {
  readonly id: string;
  readonly active: boolean;
  readonly tall?: boolean;
  readonly onHover: () => void;
  readonly onChoose: () => void;
  readonly children: ReactNode;
}

function ResultRow({ id, active, tall, onHover, onChoose, children }: ResultRowProps) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => !active && onHover()}
      onClick={onChoose}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-chip px-2 transition-colors duration-(--dur-hover)",
        tall ? "py-1.5" : "h-8",
        active && "bg-selected",
      )}
    >
      {children}
    </div>
  );
}
