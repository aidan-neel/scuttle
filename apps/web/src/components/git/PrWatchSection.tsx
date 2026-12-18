import {
  Plus as PlusIcon,
  CodeSquare as CodeSquareIcon,
  Refresh as RefreshIcon,
  Repeat as RepeatIcon,
  StopCircle as StopCircleIcon,
} from "@mynaui/icons-react";
import { describeApiError, type ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { ForgeKind, PrWatch, PrWatchUntil, PullRequest } from "@scuttle/contracts";
import { isThreadId, type ThreadId } from "@scuttle/shared/ids";
import { useEffect, useState } from "react";
import { prNumberLabel } from "@/components/thread/entityLinks.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { upsertById } from "@/lib/collections.ts";
import { createLruCache } from "@/lib/lruCache.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { formatAgo } from "@/components/settings/schedulesModel.ts";
import { type Feedback, FeedbackLine, GitInput } from "./fields.tsx";
import { openExternalUrl } from "./gitApi.ts";
import { PrLinkedList, unwatchedLinks, useThreadPrLinks } from "./PrLinkedList.tsx";
import { CiLogsDialog } from "./PrCiLogsDialog.tsx";
import { type WatchTone, watchTone } from "./prWatchTone.ts";

const UNTIL_OPTIONS: ReadonlyArray<PickerOption<PrWatchUntil>> = [
  { value: "checks", label: "Until checks" },
  { value: "merged", label: "Until merged" },
];

const PASTE_URL = "url";

const TONE: Record<WatchTone, { readonly dot: string; readonly label: string }> = {
  passed: { dot: "bg-success", label: "Checks passing" },
  failed: { dot: "bg-danger", label: "Checks failing" },
  pending: { dot: "bg-warning", label: "Checks running" },
  none: { dot: "bg-fg-faint", label: "No checks" },
  merged: { dot: "bg-primary", label: "Merged" },
  closed: { dot: "bg-fg-faint", label: "Closed" },
  unknown: { dot: "bg-fg-faint", label: "Not checked yet" },
};

const COUNTERS = [
  ["passedChecks", "✓", "text-success"],
  ["failedChecks", "✕", "text-danger"],
  ["pendingChecks", "●", "text-warning"],
] as const;

interface WatchListState {
  readonly threadId: string | null;
  readonly watches: ReadonlyArray<PrWatch>;
  readonly error: string | null;
}

const prWatchCache = createLruCache<string, ReadonlyArray<PrWatch>>(64);

export function useThreadPrWatches(threadId: string | null) {
  const [state, setState] = useState<WatchListState>(() => {
    const cached = threadId !== null ? prWatchCache.get(threadId) : undefined;
    return cached !== undefined
      ? { threadId, watches: cached, error: null }
      : { threadId: null, watches: [], error: null };
  });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (threadId === null) return;
    const cached = prWatchCache.get(threadId);
    setState({ threadId, watches: cached ?? [], error: null });
    let active = true;
    void getPlatformApi()
      .then((api) => api.listPrWatches(threadId))
      .then((watches) => {
        prWatchCache.set(threadId, watches);
        if (active) setState({ threadId, watches, error: null });
      })
      .catch((cause: unknown) => {
        if (active) {
          setState((current) => ({
            threadId,
            watches: current.threadId === threadId ? current.watches : [],
            error: describeApiError(cause, "Could not load watched pull requests."),
          }));
        }
      });
    return () => {
      active = false;
    };
  }, [threadId, reloadKey]);

  usePlatformEvents((event) => {
    if (event.kind === "prWatch.updated" && event.watch.threadId === threadId) {
      const watch = event.watch;
      setState((current) => {
        if (current.threadId !== threadId) return current;
        const watches = upsertById(current.watches, watch);
        prWatchCache.set(threadId, watches);
        return { ...current, watches };
      });
    } else if (event.kind === "prWatch.deleted" && event.threadId === threadId) {
      const watchId = event.watchId;
      setState((current) => {
        const watches = current.watches.filter((watch) => watch.id !== watchId);
        if (current.threadId === threadId) prWatchCache.set(threadId, watches);
        return { ...current, watches };
      });
    }
  });

  const current = state.threadId === threadId && threadId !== null;
  const cachedWatches = threadId === null ? [] : (prWatchCache.get(threadId) ?? []);
  const watches = current ? state.watches : cachedWatches;
  return {
    watches,
    error: current ? state.error : null,
    refresh: () => setReloadKey((key) => key + 1),
  };
}

function CheckCounts({ watch }: { readonly watch: PrWatch }) {
  const snapshot = watch.lastSnapshot;
  if (snapshot === undefined) return <span>Waiting for first check</span>;
  return (
    <>
      <span className="sr-only">
        {snapshot.passedChecks} passed, {snapshot.failedChecks} failed, {snapshot.pendingChecks}{" "}
        pending
      </span>
      <span aria-hidden className="inline-flex items-center gap-1.5 font-mono tabular-nums">
        {COUNTERS.map(([key, glyph, color]) => (
          <span key={key} className={snapshot[key] > 0 ? color : undefined}>
            {glyph} {snapshot[key]}
          </span>
        ))}
      </span>
      {snapshot.mergeable === "conflicting" && (
        <span className="rounded-chip bg-danger/14 px-1.5 text-danger">Conflicts</span>
      )}
    </>
  );
}

function WatchCard({ threadId, watch }: { readonly threadId: ThreadId; readonly watch: PrWatch }) {
  const [busy, setBusy] = useState<"poll" | "rerun" | "stop" | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const tone = TONE[watchTone(watch)];
  const failing = (watch.lastSnapshot?.failedChecks ?? 0) > 0;

  const act = async (
    kind: "poll" | "rerun" | "stop",
    run: (api: ScuttlePlatformApi) => Promise<unknown>,
    done?: string,
  ) => {
    setBusy(kind);
    setFeedback(null);
    try {
      await run(await getPlatformApi());
      if (done !== undefined) setFeedback({ tone: "ok", text: done });
    } catch (cause) {
      setFeedback({ tone: "error", text: describeApiError(cause, "That didn't work. Try again.") });
    }
    setBusy(null);
  };

  return (
    <li className="space-y-1 rounded-row bg-fg/[0.03] px-2 py-1.5 shadow-[inset_0_0_0_1px_var(--color-edge)]">
      <div className="flex min-w-0 items-center gap-2">
        <span
          role="img"
          aria-label={tone.label}
          title={tone.label}
          className={cn("size-2 shrink-0 rounded-full", tone.dot)}
        />
        <button
          type="button"
          tabIndex={0}
          onClick={() => openExternalUrl(watch.url)}
          className="min-w-0 flex-1 cursor-pointer truncate rounded-chip text-left text-label text-fg outline-none hover:underline focus-visible:shadow-focus"
        >
          <span className="font-mono text-fg-muted">{prNumberLabel(watch)}</span> {watch.title}
        </button>
        <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 text-meta leading-5 text-fg-secondary">
          {watch.status === "settled"
            ? "Settled"
            : UNTIL_OPTIONS.find((option) => option.value === watch.until)?.label}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pl-4 text-meta text-fg-muted">
        <CheckCounts watch={watch} />
        {watch.lastCheckedAt !== undefined && (
          <span className="text-fg-faint">· {formatAgo(watch.lastCheckedAt, Date.now())}</span>
        )}
      </div>
      {watch.lastError !== undefined && (
        <p className="pl-4 text-meta break-words text-danger">{watch.lastError}</p>
      )}
      <div className="flex items-center gap-0.5 pl-3">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy !== null}
          onClick={() => void act("poll", (api) => api.pollPrWatch(watch.id))}
        >
          <Icon icon={RefreshIcon} className={cn(busy === "poll" && "animate-spin")} />
          Check now
        </Button>
        {failing && (
          <>
            <Button variant="ghost" size="sm" onClick={() => setLogsOpen(true)}>
              <Icon icon={CodeSquareIcon} />
              Logs
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() =>
                void act(
                  "rerun",
                  (api) => api.rerunPrCi({ threadId, url: watch.url }),
                  "Rerunning failed checks.",
                )
              }
            >
              <Icon icon={RepeatIcon} />
              Rerun
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={busy !== null}
          className="ml-auto hover:text-danger"
          onClick={() => void act("stop", (api) => api.unwatchPr(watch.id))}
        >
          <Icon icon={StopCircleIcon} />
          Stop
        </Button>
      </div>
      <FeedbackLine feedback={feedback} />
      <CiLogsDialog threadId={threadId} watch={watch} open={logsOpen} onOpenChange={setLogsOpen} />
    </li>
  );
}

function WatchForm({
  threadId,
  forge,
  candidates,
  onWatched,
  onCancel,
}: {
  readonly threadId: ThreadId;
  readonly forge: ForgeKind;
  readonly candidates: ReadonlyArray<PullRequest>;
  readonly onWatched: () => void;
  readonly onCancel: () => void;
}) {
  const [target, setTarget] = useState(() => String(candidates[0]?.number ?? PASTE_URL));
  const [url, setUrl] = useState("");
  const [until, setUntil] = useState<PrWatchUntil>("checks");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const picked = candidates.find((item) => String(item.number) === target);
  const watchUrl = picked?.url ?? url.trim();
  const options: ReadonlyArray<PickerOption<string>> = [
    ...candidates.map((item) => ({
      value: String(item.number),
      label: `${prNumberLabel({ forge, number: item.number })} ${item.title}`,
    })),
    { value: PASTE_URL, label: "Paste a link…" },
  ];

  const submit = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const api = await getPlatformApi();
      const created = await api.watchPr({ threadId, url: watchUrl, until });
      void api.pollPrWatch(created.id).catch(() => undefined);
      onWatched();
    } catch (cause) {
      setFeedback({
        tone: "error",
        text: describeApiError(cause, "Could not watch that pull request."),
      });
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-1.5 rounded-row bg-fg/[0.03] p-1.5 shadow-[inset_0_0_0_1px_var(--color-edge)]"
      onSubmit={(event) => {
        event.preventDefault();
        if (watchUrl.length > 0) void submit();
      }}
    >
      {candidates.length > 0 && (
        <Picker
          label="Pull request"
          value={target}
          options={options}
          onValueChange={setTarget}
          variant="field"
          className="w-full"
        />
      )}
      {picked === undefined && (
        <GitInput
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://github.com/owner/repo/pull/142"
          aria-label="Pull request link"
          className="font-mono"
          autoFocus
        />
      )}
      <div className="flex items-center gap-1">
        <Picker
          label="Watch until"
          value={until}
          options={UNTIL_OPTIONS}
          onValueChange={setUntil}
          variant="field"
        />
        <div className="flex-1" />
        <Button type="button" variant="ghost" size="md" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="md" disabled={busy || watchUrl.length === 0}>
          {busy ? "Watching…" : "Watch"}
        </Button>
      </div>
      <FeedbackLine feedback={feedback} />
    </form>
  );
}

export function PrWatchSection({
  threadId,
  openPullRequests,
  forge = "github",
}: {
  readonly threadId: string | null;
  readonly openPullRequests: ReadonlyArray<PullRequest>;
  readonly forge?: ForgeKind;
}) {
  const { watches, error, refresh } = useThreadPrWatches(threadId);
  const { links, refresh: refreshLinks } = useThreadPrLinks(threadId);
  const [adding, setAdding] = useState(false);
  if (threadId === null || !isThreadId(threadId)) return null;

  const linkedOnly = unwatchedLinks(links, watches);

  const watchedUrls = new Set(watches.map((watch) => watch.url));
  const candidates = openPullRequests.filter((item) => !watchedUrls.has(item.url));

  return (
    <section aria-label="Watched pull requests" className="space-y-1 px-1 pb-1">
      <div className="flex min-h-6 items-center justify-between gap-2 px-1">
        <h3 className="text-label font-medium text-fg-secondary">CI watch</h3>
        {!adding && (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Icon icon={PlusIcon} />
            Watch {forge === "gitlab" ? "an MR" : "a PR"}
          </Button>
        )}
      </div>
      {error !== null && <FeedbackLine feedback={{ tone: "error", text: error }} />}
      {adding && (
        <WatchForm
          threadId={threadId}
          forge={forge}
          candidates={candidates}
          onCancel={() => setAdding(false)}
          onWatched={() => {
            setAdding(false);
            refresh();
          }}
        />
      )}
      {watches.length > 0 ? (
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {watches.map((watch) => (
            <WatchCard key={watch.id} threadId={threadId} watch={watch} />
          ))}
        </ul>
      ) : (
        !adding &&
        linkedOnly.length === 0 && (
          <p className="px-1 pb-1 text-label text-fg-muted">
            Watch a PR to wake this thread when checks fail, comments arrive, or it merges.
          </p>
        )
      )}
      <PrLinkedList
        threadId={threadId}
        links={linkedOnly}
        onChanged={() => {
          refresh();
          refreshLinks();
        }}
      />
    </section>
  );
}
