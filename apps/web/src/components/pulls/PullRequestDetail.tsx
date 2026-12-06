import {
  ArrowLeft as ArrowLeftIcon,
  Check as CheckIcon,
  ClockCircle as ClockIcon,
  ExternalLink as ExternalLinkIcon,
  Minus as MinusIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PrCheckItem, PrCheckStatus, PrWatch, Thread } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { formatAgo } from "@/components/settings/schedulesModel.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils.ts";
import { PullRequestStateIcon } from "./PullRequestList.tsx";
import { type PullRequestEntry, statusSummary } from "./pullRequestGroups.ts";
import { repoNumberLabel } from "./pullRequestSearch.ts";

const FORGE_NAME = { github: "GitHub", gitlab: "GitLab" } as const;
const VISIBLE_CHECKS = 8;

type ChecksState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly checks: ReadonlyArray<PrCheckItem> }
  | { readonly kind: "error"; readonly message: string };

const checksCache = new Map<string, ReadonlyArray<PrCheckItem>>();

const CHECK_ICON: Record<PrCheckStatus, { readonly icon: UiIcon; readonly tone: string }> = {
  passed: { icon: CheckIcon, tone: "text-success" },
  failed: { icon: XIcon, tone: "text-danger" },
  pending: { icon: ClockIcon, tone: "text-warning" },
  skipped: { icon: MinusIcon, tone: "text-fg-muted" },
  neutral: { icon: MinusIcon, tone: "text-fg-muted" },
};

const CHECK_ORDER: Record<PrCheckStatus, number> = {
  failed: 0,
  pending: 1,
  passed: 2,
  neutral: 3,
  skipped: 4,
};

function useChecks(entry: PullRequestEntry) {
  const [state, setState] = useState<ChecksState>(() => {
    const cached = checksCache.get(entry.key);
    return cached === undefined ? { kind: "loading" } : { kind: "ready", checks: cached };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const cached = checksCache.get(entry.key);
    setState(cached === undefined ? { kind: "loading" } : { kind: "ready", checks: cached });
    void getPlatformApi()
      .then((api) => api.readPr({ projectId: entry.projectId, number: entry.pull.number }))
      .then((snapshot) => {
        const checks = snapshot.checks.toSorted(
          (a, b) => CHECK_ORDER[a.status] - CHECK_ORDER[b.status],
        );
        checksCache.set(entry.key, checks);
        if (active) setState({ kind: "ready", checks });
      })
      .catch((error: unknown) => {
        if (!active || checksCache.has(entry.key)) return;
        setState({ kind: "error", message: describeApiError(error, "Could not load checks.") });
      });
    return () => {
      active = false;
    };
  }, [entry.key, attempt]);

  return { state, retry: () => setAttempt((value) => value + 1) };
}

function ChecksSection({ entry }: { readonly entry: PullRequestEntry }) {
  const { state, retry } = useChecks(entry);
  const [expanded, setExpanded] = useState(false);
  const firstRevealedRef = useRef<HTMLLIElement | null>(null);
  const checks = state.kind === "ready" ? state.checks : [];
  const visible = expanded ? checks : checks.slice(0, VISIBLE_CHECKS);
  const overflow = checks.length - VISIBLE_CHECKS;

  // The revealed checks render above the toggle, so focus starts at the first of them.
  const toggleChecks = () => {
    if (expanded) {
      setExpanded(false);
      return;
    }

    flushSync(() => setExpanded(true));
    firstRevealedRef.current?.focus();
  };

  return (
    <section aria-labelledby="pull-checks-heading" className="flex flex-col">
      <div className="flex h-7 items-center gap-2">
        <h3 id="pull-checks-heading" className="text-label font-medium text-fg">
          Checks
        </h3>
        <span className="text-meta text-fg-muted">{statusSummary(entry.pull)}</span>
      </div>

      {state.kind === "loading" && (
        <p className="border-t border-line py-2 text-meta text-fg-muted">Loading checks…</p>
      )}

      {state.kind === "error" && (
        <div className="flex items-center gap-2 border-t border-line py-2">
          <p className="min-w-0 flex-1 text-meta text-danger">{state.message}</p>
          <Button variant="ghost" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      )}

      {state.kind === "ready" && checks.length === 0 && (
        <p className="border-t border-line py-2 text-meta text-fg-muted">
          No checks reported for this {entry.forge === "gitlab" ? "merge" : "pull"} request.
        </p>
      )}

      {visible.length > 0 && (
        <ul id="pull-checks-list">
          {visible.map((check, index) => {
            const meta = CHECK_ICON[check.status];
            const firstRevealed = index === VISIBLE_CHECKS;
            return (
              <li
                key={`${check.name}-${index}`}
                ref={firstRevealed ? firstRevealedRef : undefined}
                tabIndex={firstRevealed ? -1 : undefined}
                aria-label={firstRevealed ? `${check.name}, ${check.status}` : undefined}
                className="flex h-8 items-center gap-2.5 border-t border-line outline-none focus-visible:shadow-focus"
              >
                <Icon icon={meta.icon} label={check.status} className={cn("size-3.5", meta.tone)} />
                <span className="min-w-0 flex-1 truncate font-mono text-meta text-fg-secondary">
                  {check.name}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {overflow > 0 && (
        <button
          type="button"
          tabIndex={0}
          aria-expanded={expanded}
          aria-controls="pull-checks-list"
          onClick={toggleChecks}
          className="flex h-8 cursor-pointer items-center border-t border-line pl-6 text-left text-meta text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
        >
          {expanded ? "Show fewer" : `${overflow} more`}
        </button>
      )}
    </section>
  );
}

function OriginCard({
  thread,
  watch,
  watchThread,
}: {
  readonly thread: Thread | undefined;
  readonly watch: PrWatch | undefined;
  readonly watchThread: Thread | undefined;
}) {
  const linked = thread ?? watchThread;
  if (linked === undefined) return null;

  const relation = thread !== undefined ? "Opened from" : "Watched from";

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-canvas border border-edge bg-panel px-4 py-3.5">
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <p className="truncate text-body text-fg-secondary">
          {relation} <span className="font-medium text-fg">{linked.title}</span>
        </p>
        {watch !== undefined && (
          <p className="flex items-center gap-1.5 text-meta text-fg-muted">
            <span className="size-1.5 shrink-0 rounded-full bg-success" />
            Watching until {watch.until === "merged" ? "merged" : "checks finish"}
            {watch.lastCheckedAt !== undefined &&
              ` · checked ${formatAgo(watch.lastCheckedAt, Date.now())}`}
          </p>
        )}
      </div>
      <Link
        to="/threads/$threadId"
        params={{ threadId: linked.id }}
        tabIndex={0}
        className={buttonClass("outline", "md")}
      >
        Open thread
      </Link>
    </div>
  );
}

export function PullRequestDetail({
  entry,
  thread,
  watch,
  watchThread,
  showBack,
}: {
  readonly entry: PullRequestEntry;
  readonly thread: Thread | undefined;
  readonly watch: PrWatch | undefined;
  readonly watchThread: Thread | undefined;
  readonly showBack: boolean;
}) {
  const { pull } = entry;
  const status = pull.status;

  return (
    <article
      aria-labelledby="pull-detail-title"
      className="flex min-w-0 flex-col gap-7 px-5 py-6 @2xl/pull:px-8 @2xl/pull:py-7"
    >
      <header className="flex flex-col gap-2.5">
        {showBack && (
          <Link
            to="/pulls"
            replace
            tabIndex={0}
            data-pull-back=""
            className={buttonClass("ghost", "md", "-ml-2 self-start text-fg-secondary")}
          >
            <Icon icon={ArrowLeftIcon} />
            Pull requests
          </Link>
        )}
        <div className="flex min-w-0 items-start gap-2">
          <p className="flex min-w-0 flex-1 items-start gap-2 py-1 font-mono text-meta text-fg-muted">
            <PullRequestStateIcon entry={entry} />
            <span className="min-w-0 wrap-anywhere">
              {repoNumberLabel(entry)} · {pull.headBranch} → {pull.baseBranch}
            </span>
          </p>
          {!showBack && (
            <Link
              to="/pulls"
              replace
              tabIndex={0}
              aria-label="Close pull request details"
              className={buttonClass("ghost", "icon", "-mt-0.5 -mr-1.5 shrink-0 text-fg-muted")}
            >
              <Icon icon={XIcon} />
            </Link>
          )}
        </div>
        <h2
          id="pull-detail-title"
          className="text-[1.375rem] leading-7 font-semibold tracking-[-0.015em] text-pretty wrap-anywhere text-fg"
        >
          {pull.title}
        </h2>
        <div className="flex flex-wrap items-center gap-2 pt-1.5">
          <Button variant="primary" size="lg" onClick={() => openExternalUrl(pull.url)}>
            Open on {FORGE_NAME[entry.forge]}
            <Icon icon={ExternalLinkIcon} className="size-3.5" />
          </Button>
          <div className="flex-1" />
          {status.kind === "known" && (
            <p className="flex gap-1.5 font-mono text-label">
              <span className="text-success">+{status.additions.toLocaleString()}</span>
              <span className="text-danger">−{status.deletions.toLocaleString()}</span>
              <span className="text-fg-muted">
                · {status.changedFiles} {status.changedFiles === 1 ? "file" : "files"}
              </span>
            </p>
          )}
        </div>
        {pull.author !== null && (
          <p className="text-meta text-fg-muted">
            {pull.author} · {entry.projectName}
          </p>
        )}
      </header>

      <OriginCard thread={thread} watch={watch} watchThread={watchThread} />

      <ChecksSection key={entry.key} entry={entry} />
    </article>
  );
}
