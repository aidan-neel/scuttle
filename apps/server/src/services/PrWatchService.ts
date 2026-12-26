import { omitUndefined } from "@scuttle/shared/object";
import type {
  LinkPrInput,
  PrActionResult,
  PrCiLogsInput,
  PrCiLogsResult,
  PrLink,
  PrMergeInput,
  PrMergeResult,
  PrReadInput,
  PrRespondInput,
  PrRespondResult,
  PrReviewInput,
  PrSectionsInput,
  PrSectionsResult,
  PrSnapshot,
  PrUpdateInput,
  PrWatch,
  PrWatchStatus,
  PrWatchUntil,
  UnlinkPrInput,
  WatchPrInput,
} from "@scuttle/contracts";
import { PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import { isPrHeldForThread } from "./agent/workerHold.ts";
import { readLeadHost, threadIsHere } from "./environment/leadHost.ts";
import * as EventBus from "./EventBus.ts";
import * as GitService from "./GitService.ts";
import { ForgeAccounts } from "./gitForge/forgeAccounts.ts";
import type { FetchFn } from "./gitForge/forgeHttp.ts";
import { type CommandRunner, runCommand } from "./gitForge/processRunner.ts";
import {
  mergePullRequest,
  respondToPullRequest,
  reviewPullRequest,
  updatePullRequest,
} from "./gitForge/pullRequestMutations.ts";
import { fetchPrSections } from "./gitForge/pullRequestSections.ts";
import { type MergeabilityRetry, withBaseStatus } from "./prWatch/baseStatus.ts";
import { makeGithubAccess } from "./prWatch/githubAccount.ts";
import {
  diffPrSnapshots,
  fetchCiLogs,
  fetchPrSnapshot,
  type PrCiRerunResult,
  rerunFailedChecks,
} from "./prWatch/prPolling.ts";
import type { PrPollingError } from "./prWatch/prPollingError.ts";
import { hasCiConfig, unreachableChecksWarning } from "./prWatch/prWatchCreateInfo.ts";
import { makePrLinkStore } from "./prWatch/prLinks.ts";
import {
  makePrTargetResolver,
  type PrTargetInput,
  type ResolvedPrTarget,
  type SavedPrTarget,
} from "./prWatch/prTarget.ts";
import { formatWakePrompt } from "./prWatch/prWatchHelpers.ts";
import { PR_WATCH_COLS, type PrWatchRow, readWatch, rowToWatch } from "./prWatch/prWatchRows.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ThreadService from "./ThreadService.ts";

export type PrWatchErrorReason =
  | "invalid"
  | "not-found"
  | "conflict"
  | "unavailable"
  | "command-failed";

export class PrWatchError extends Schema.TaggedError<PrWatchError>()("PrWatchError", {
  reason: Schema.Literals(["invalid", "not-found", "conflict", "unavailable", "command-failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

interface PrWatchServiceOptions {
  readonly runner?: CommandRunner;
  readonly fetch?: FetchFn;
  readonly pollIntervalMs?: number;
  readonly enablePolling?: boolean;
  readonly mergeabilityRetry?: MergeabilityRetry;
}

const rewatchBaseline = (prev: PrSnapshot): PrSnapshot => {
  const nonFailedChecks = prev.checks.filter((c) => c.status !== "failed");
  return {
    ...prev,
    state: "open",
    mergeable: "unknown",
    checks: nonFailedChecks,
    passedChecks: nonFailedChecks.filter((c) => c.status === "passed").length,
    failedChecks: 0,
    pendingChecks: nonFailedChecks.filter((c) => c.status === "pending").length,
  };
};

const firstPollRetryBaseline = (snapshot: PrSnapshot): PrSnapshot => ({
  ...snapshot,
  state: "open",
  mergeable: "unknown",
  headSha: "",
  checks: [],
  passedChecks: 0,
  failedChecks: 0,
  pendingChecks: 0,
});

const failWatch = (reason: PrWatchErrorReason, detail: string) =>
  Effect.fail(new PrWatchError({ reason, detail }));
const mapPollErr = (err: PrPollingError): PrWatchError =>
  new PrWatchError({ reason: err.reason, detail: err.detail });
export interface PrWatchServiceShape {
  readonly listWatches: (threadId?: ThreadId) => Effect.Effect<ReadonlyArray<PrWatch>>;
  readonly watch: (
    input: WatchPrInput,
  ) => Effect.Effect<PrWatch & { readonly warning?: string }, PrWatchError>;
  readonly unwatch: (watchId: PrWatchId) => Effect.Effect<void, PrWatchError>;
  readonly unwatchByTarget: (
    threadId: ThreadId,
    repo?: string,
    number?: number,
  ) => Effect.Effect<number, PrWatchError>;
  readonly pollOne: (watchId: PrWatchId) => Effect.Effect<PrWatch, PrWatchError>;
  readonly pollAll: () => Effect.Effect<ReadonlyArray<PrWatch>>;
  readonly readPr: (input: PrReadInput) => Effect.Effect<PrSnapshot, PrWatchError>;
  readonly getCiLogs: (input: PrCiLogsInput) => Effect.Effect<PrCiLogsResult, PrWatchError>;
  readonly rerunCi: (input: PrCiLogsInput) => Effect.Effect<PrCiRerunResult, PrWatchError>;
  readonly listLinks: (threadId?: ThreadId) => Effect.Effect<ReadonlyArray<PrLink>>;
  readonly linkPr: (input: LinkPrInput) => Effect.Effect<PrLink, PrWatchError>;
  readonly unlinkPr: (input: UnlinkPrInput) => Effect.Effect<number>;
  readonly readPrSections: (
    input: PrSectionsInput,
  ) => Effect.Effect<PrSectionsResult, PrWatchError>;
  readonly mergePr: (input: PrMergeInput) => Effect.Effect<PrMergeResult, PrWatchError>;
  readonly updatePr: (input: PrUpdateInput) => Effect.Effect<PrActionResult, PrWatchError>;
  readonly respondPr: (input: PrRespondInput) => Effect.Effect<PrRespondResult, PrWatchError>;
  readonly reviewPr: (input: PrReviewInput) => Effect.Effect<PrActionResult, PrWatchError>;
}

export class PrWatchService extends Context.Service<PrWatchService, PrWatchServiceShape>()(
  "scuttle/server/PrWatchService",
) {}

const makePrWatchService = (options?: PrWatchServiceOptions) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const threads = yield* ThreadService.ThreadService;
    const projects = yield* ProjectService.ProjectService;
    const git = yield* GitService.GitService;
    const runner = options?.runner ?? runCommand;
    const fetchFn: FetchFn = options?.fetch ?? ((input, init) => fetch(input, init));
    const accounts = yield* ForgeAccounts;
    const pollIntervalMs = options?.pollIntervalMs ?? 30_000;
    const enablePolling = options?.enablePolling ?? true;
    let disposed = false;

    yield* Effect.acquireRelease(Effect.void, () =>
      Effect.sync(() => {
        disposed = true;
      }),
    );

    const listWatches = (threadId?: ThreadId): Effect.Effect<ReadonlyArray<PrWatch>> =>
      Effect.sync(() => {
        const rows = threadId
          ? db
              .query<PrWatchRow, [string]>(
                `SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE thread_id = ? AND ${threadIsHere("pr_watches.thread_id")} ORDER BY updated_at DESC`,
              )
              .all(threadId)
          : db
              .query<PrWatchRow, []>(
                `SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE ${threadIsHere("pr_watches.thread_id")} ORDER BY updated_at DESC`,
              )
              .all();
        return rows.map(rowToWatch);
      });

    const { githubFor, withGithub } = makeGithubAccess(accounts, fetchFn);

    const links = makePrLinkStore(db);
    const savedTargets = (threadId: ThreadId): ReadonlyArray<SavedPrTarget> => {
      const watches = db
        .query<PrWatchRow, [string]>(
          `SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE thread_id = ? ORDER BY updated_at DESC`,
        )
        .all(threadId)
        .map(rowToWatch);
      return [
        ...watches.filter((w) => w.status === "watching"),
        ...watches.filter((w) => w.status !== "watching"),
        ...links.list(threadId),
      ];
    };
    const resolveTarget = makePrTargetResolver({
      threads,
      projects,
      git,
      runner,
      githubFor,
      savedTargets,
      fail: (reason, detail) => new PrWatchError({ reason, detail }),
    });

    const watch = Effect.fn("PrWatchService.watch")(function* (input: WatchPrInput) {
      const target = yield* resolveTarget(input, { preferSaved: false, requireThread: true });
      const host = readLeadHost(db, input.threadId);
      if (host)
        return yield* failWatch(
          "conflict",
          `That conversation is on ${host.name}. Watch it there.`,
        );
      const now = new Date().toISOString();
      const until: PrWatchUntil = input.until ?? "checks";
      const existing = db
        .query<PrWatchRow, [string, string, number]>(
          `SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE thread_id = ? AND repo = ? AND pr_number = ?`,
        )
        .get(input.threadId, target.repo, target.number);
      const id = existing ? PrWatchId.make(existing.id) : PrWatchId.make(crypto.randomUUID());
      if (existing) {
        const previousSnapshot = rowToWatch(existing).lastSnapshot;
        const baseline = previousSnapshot
          ? JSON.stringify(rewatchBaseline(previousSnapshot))
          : null;
        db.query(
          "UPDATE pr_watches SET forge = ?, url = ?, until_mode = ?, status = 'watching', last_error = NULL, last_snapshot_json = ?, last_head_sha = NULL, last_wake_reason = NULL, updated_at = ? WHERE id = ?",
        ).run(target.forge, target.url, until, baseline, now, id);
      } else {
        db.query(
          "INSERT INTO pr_watches (id, thread_id, project_id, forge, repo, pr_number, url, title, until_mode, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, 'watching', ?, ?)",
        ).run(
          id,
          input.threadId,
          target.projectId!,
          target.forge,
          target.repo,
          target.number,
          target.url,
          until,
          now,
          now,
        );
      }
      const first = yield* fetchPrSnapshot(runner, withGithub(target)).pipe(Effect.option);
      if (first._tag === "Some" && !disposed)
        db.query("UPDATE pr_watches SET title = ? WHERE id = ?").run(first.value.title, id);
      const saved = readWatch(db, id);
      if (!saved) return yield* failWatch("not-found", "The watch was removed while being added.");
      links.upsert(
        { ...target, threadId: input.threadId, projectId: saved.projectId, title: saved.title },
        now,
      );
      eventBus.publishSync({ kind: "prWatch.updated", watch: saved });
      const warning =
        first._tag === "Some"
          ? unreachableChecksWarning({
              until,
              snapshot: first.value,
              ciConfigured: target.cwd !== undefined && hasCiConfig(target.cwd, target.forge),
            })
          : undefined;
      return { ...saved, ...(warning ? { warning } : {}) };
    });

    const deleteWatch = (watchId: PrWatchId, threadId: ThreadId): void => {
      db.query("DELETE FROM pr_watches WHERE id = ?").run(watchId);
      eventBus.publishSync({ kind: "prWatch.deleted", watchId, threadId });
    };

    const requireWatch = Effect.fn("PrWatchService.requireWatch")(function* (watchId: PrWatchId) {
      const existing = readWatch(db, watchId);
      if (!existing || readLeadHost(db, existing.threadId))
        return yield* failWatch("not-found", `PR watch "${watchId}" was not found.`);
      return existing;
    });

    const unwatch = Effect.fn("PrWatchService.unwatch")(function* (watchId: PrWatchId) {
      const existing = yield* requireWatch(watchId);
      deleteWatch(watchId, existing.threadId);
    });

    const unwatchByTarget = Effect.fn("PrWatchService.unwatchByTarget")(function* (
      threadId: ThreadId,
      repo?: string,
      number?: number,
    ) {
      const matches = (yield* listWatches(threadId)).filter(
        (w) =>
          (repo === undefined || w.repo === repo) && (number === undefined || w.number === number),
      );
      for (const item of matches) deleteWatch(item.id, item.threadId);
      return matches.length;
    });

    const recordError = (watchId: PrWatchId, message: string, now: string): void => {
      if (disposed) return;
      db.query(
        "UPDATE pr_watches SET last_error = ?, last_checked_at = ?, updated_at = ? WHERE id = ?",
      ).run(message, now, now, watchId);
      const updated = readWatch(db, watchId);
      if (updated) eventBus.publishSync({ kind: "prWatch.updated", watch: updated });
    };

    const pollOne = Effect.fn("PrWatchService.pollOne")(function* (watchId: PrWatchId) {
      const existing = yield* requireWatch(watchId);
      const threadOpt = yield* threads.get(existing.threadId).pipe(Effect.option);
      const cwd = threadOpt._tag === "Some" ? threadOpt.value.cwd : undefined;
      const target = withGithub({
        forge: existing.forge,
        repo: existing.repo,
        number: existing.number,
        url: existing.url,
        cwd,
      });
      const polled = yield* fetchPrSnapshot(runner, target).pipe(
        Effect.tapError((err) =>
          Effect.sync(() => recordError(watchId, err.message, new Date().toISOString())),
        ),
        Effect.mapError(mapPollErr),
      );
      const isWaking =
        existing.status === "watching" &&
        diffPrSnapshots(existing.lastSnapshot, polled, existing.until).wakeReasons.length > 0;
      const snapshot = isWaking
        ? yield* withBaseStatus(runner, target, polled, options?.mergeabilityRetry)
        : polled;
      if (disposed) return existing;
      const current = readWatch(db, watchId);
      if (current?.updatedAt !== existing.updatedAt) return current ?? existing;
      // It moved during the read. Its new machine compares with the same saved state.
      if (readLeadHost(db, existing.threadId)) return existing;

      const now = new Date().toISOString();
      const diff =
        existing.status === "watching"
          ? diffPrSnapshots(existing.lastSnapshot, snapshot, existing.until)
          : { wakeReasons: [], shouldSettle: false };
      const nextStatus: PrWatchStatus =
        existing.status === "watching"
          ? diff.shouldSettle
            ? "settled"
            : "watching"
          : existing.status;
      const nextWakeReason =
        diff.wakeReasons.length > 0
          ? diff.wakeReasons.join("; ")
          : (existing.lastWakeReason ?? null);

      if (diff.wakeReasons.length > 0 && !disposed) {
        const prompt = formatWakePrompt(
          existing.lastSnapshot,
          snapshot,
          diff.wakeReasons,
          diff.shouldSettle,
        );
        const dispatched = yield* threads
          .dispatchTurn(existing.threadId, { prompt, mode: "queue" }, { origin: "system" })
          .pipe(
            Effect.as(true),
            Effect.catch((err) =>
              Effect.sync(() => {
                recordError(watchId, `Wake failed: ${err.message}`, now);
                return false;
              }),
            ),
          );
        if (!dispatched || disposed) {
          if (!disposed && existing.lastSnapshot === undefined) {
            db.query("UPDATE pr_watches SET last_snapshot_json = ? WHERE id = ?").run(
              JSON.stringify(firstPollRetryBaseline(snapshot)),
              watchId,
            );
          }
          const updated = readWatch(db, watchId) ?? existing;
          return updated;
        }
      }

      db.query(
        "UPDATE pr_watches SET title = ?, url = ?, status = ?, last_head_sha = ?, last_snapshot_json = ?, last_wake_reason = ?, last_error = NULL, last_checked_at = ?, updated_at = ? WHERE id = ?",
      ).run(
        snapshot.title,
        snapshot.url,
        nextStatus,
        snapshot.headSha,
        JSON.stringify(snapshot),
        nextWakeReason,
        now,
        now,
        watchId,
      );
      const updated = readWatch(db, watchId) ?? existing;
      if (!disposed) eventBus.publishSync({ kind: "prWatch.updated", watch: updated });
      return updated;
    });

    const pollAll = Effect.fn("PrWatchService.pollAll")(function* () {
      if (disposed) return [];
      const rows = db
        .query<{ id: string; thread_id: string; url: string }, []>(
          `SELECT id, thread_id, url FROM pr_watches WHERE status = 'watching'
           AND ${threadIsHere("pr_watches.thread_id")} ORDER BY updated_at DESC`,
        )
        .all()
        .filter((row) => !isPrHeldForThread(db, ThreadId.make(row.thread_id), row.url));
      const results: PrWatch[] = [];
      for (const row of rows) {
        if (disposed) break;
        const polled = yield* pollOne(PrWatchId.make(row.id)).pipe(
          Effect.catch(() => Effect.succeed(null)),
        );
        if (polled !== null) results.push(polled);
      }
      return results;
    });

    const resolveAndRun = <A>(
      input: PrTargetInput,
      fn: (target: ResolvedPrTarget) => Effect.Effect<A, PrPollingError>,
    ) =>
      resolveTarget(input, { preferSaved: true, requireThread: false }).pipe(
        Effect.flatMap((t) => fn(withGithub(t)).pipe(Effect.mapError(mapPollErr))),
      );

    const linkPr = Effect.fn("PrWatchService.linkPr")(function* (input: LinkPrInput) {
      const target = yield* resolveTarget(input, { preferSaved: false, requireThread: true });
      if (target.projectId === undefined) {
        return yield* failWatch("not-found", `Thread "${input.threadId}" has no project.`);
      }
      const first = yield* fetchPrSnapshot(runner, withGithub(target)).pipe(Effect.option);
      const title = first._tag === "Some" ? first.value.title : "";
      const link = { ...target, threadId: input.threadId, projectId: target.projectId, title };
      return links.upsert(link, new Date().toISOString());
    });

    if (enablePolling) {
      const interval = Duration.millis(pollIntervalMs);
      yield* Effect.sleep(interval).pipe(
        Effect.andThen(
          pollAll().pipe(
            Effect.catchCause(() => Effect.void),
            Effect.repeat(Schedule.spaced(interval)),
          ),
        ),
        Effect.forkScoped,
      );
    }

    return PrWatchService.of({
      listWatches,
      watch,
      unwatch,
      unwatchByTarget,
      pollOne,
      pollAll,
      readPr: (input: PrReadInput) => resolveAndRun(input, (t) => fetchPrSnapshot(runner, t)),
      getCiLogs: (input: PrCiLogsInput) =>
        resolveAndRun(input, (t) =>
          fetchCiLogs(runner, t, {
            ...omitUndefined({ check: input.check, tailLines: input.tailLines }),
          }),
        ),
      rerunCi: (input: PrCiLogsInput) =>
        resolveAndRun(input, (t) => rerunFailedChecks(runner, t, input.check)),
      listLinks: (threadId) => Effect.sync(() => links.list(threadId)),
      linkPr,
      unlinkPr: (input) =>
        Effect.sync(() => links.remove(input.threadId, input.repo, input.number)),
      readPrSections: (input) =>
        resolveAndRun(input, (t) =>
          fetchPrSections(runner, t, {
            include: input.include ?? [],
            includeResolved: input.includeResolved === true,
          }),
        ),
      mergePr: (input) => resolveAndRun(input, (t) => mergePullRequest(runner, t, input)),
      updatePr: (input) => resolveAndRun(input, (t) => updatePullRequest(runner, t, input)),
      respondPr: (input) => resolveAndRun(input, (t) => respondToPullRequest(runner, t, input)),
      reviewPr: (input) => resolveAndRun(input, (t) => reviewPullRequest(runner, t, input)),
    });
  });

export const layer = (options?: PrWatchServiceOptions) =>
  Layer.effect(PrWatchService, makePrWatchService(options));
