import type { Database } from "bun:sqlite";
import type {
  ForgeKind,
  PrCiLogsInput,
  PrCiLogsResult,
  PrReadInput,
  PrSnapshot,
  PrWatch,
  PrWatchStatus,
  PrWatchUntil,
  WatchPrInput,
} from "@scuttle/contracts";
import {
  ForgeKind as ForgeKindSchema,
  PrSnapshot as PrSnapshotSchema,
  PrWatchStatus as PrWatchStatusSchema,
  PrWatchUntil as PrWatchUntilSchema,
} from "@scuttle/contracts";
import { ProjectId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import { checkAntigravityAutomationByProviderId } from "../providers/antigravityPolicy.ts";
import * as EventBus from "./EventBus.ts";
import * as GitService from "./GitService.ts";
import { type CommandRunner, runCommand } from "./gitForge/processRunner.ts";
import {
  diffPrSnapshots,
  fetchCiLogs,
  fetchPrSnapshot,
  parsePrUrl,
  type PrCiRerunResult,
  type PrPollingError,
  rerunFailedChecks,
} from "./prWatch/prPolling.ts";
import { formatWakePrompt } from "./prWatch/prWatchHelpers.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ThreadService from "./ThreadService.ts";

export type PrWatchErrorReason = "invalid" | "not-found" | "unavailable" | "command-failed";

export class PrWatchError extends Schema.TaggedError<PrWatchError>()("PrWatchError", {
  reason: Schema.Literals(["invalid", "not-found", "unavailable", "command-failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export interface PrWatchServiceOptions {
  readonly runner?: CommandRunner;
  readonly pollIntervalMs?: number;
  readonly enablePolling?: boolean;
}

interface PrWatchRow {
  readonly id: string;
  readonly thread_id: string;
  readonly project_id: string;
  readonly forge: string;
  readonly repo: string;
  readonly pr_number: number;
  readonly url: string;
  readonly title: string;
  readonly until_mode: string;
  readonly status: string;
  readonly last_head_sha: string | null;
  readonly last_snapshot_json: string | null;
  readonly last_wake_reason: string | null;
  readonly last_error: string | null;
  readonly last_checked_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const COLS =
  "id, thread_id, project_id, forge, repo, pr_number, url, title, until_mode, status, last_head_sha, last_snapshot_json, last_wake_reason, last_error, last_checked_at, created_at, updated_at";
const decodeOpt = <A>(schema: Schema.Decoder<A>, raw: unknown, fallback: A): A => {
  const res = Schema.decodeUnknownOption(schema)(raw);
  return res._tag === "Some" ? res.value : fallback;
};

const rowToWatch = (row: PrWatchRow): PrWatch => {
  const snap = row.last_snapshot_json
    ? Schema.decodeUnknownOption(Schema.fromJsonString(PrSnapshotSchema))(row.last_snapshot_json)
    : null;
  return {
    id: PrWatchId.make(row.id),
    threadId: ThreadId.make(row.thread_id),
    projectId: ProjectId.make(row.project_id),
    forge: decodeOpt(ForgeKindSchema, row.forge, "github"),
    repo: row.repo,
    number: row.pr_number,
    url: row.url,
    title: row.title,
    until: decodeOpt(PrWatchUntilSchema, row.until_mode, "checks"),
    status: decodeOpt(PrWatchStatusSchema, row.status, "watching"),
    ...(row.last_head_sha !== null ? { lastHeadSha: row.last_head_sha } : {}),
    ...(snap && snap._tag === "Some" ? { lastSnapshot: snap.value } : {}),
    ...(row.last_wake_reason !== null ? { lastWakeReason: row.last_wake_reason } : {}),
    ...(row.last_error !== null ? { lastError: row.last_error } : {}),
    ...(row.last_checked_at !== null ? { lastCheckedAt: row.last_checked_at } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const readWatch = (db: Database, id: PrWatchId): PrWatch | null => {
  const row = db.query<PrWatchRow, [string]>(`SELECT ${COLS} FROM pr_watches WHERE id = ?`).get(id);
  return row ? rowToWatch(row) : null;
};

const failWatch = (reason: PrWatchErrorReason, detail: string) =>
  Effect.fail(new PrWatchError({ reason, detail }));
const mapPollErr = (err: PrPollingError): PrWatchError =>
  new PrWatchError({ reason: err.reason, detail: err.detail });
const defaultPrUrl = (forge: ForgeKind, repo: string, num: number): string =>
  forge === "gitlab"
    ? `https://gitlab.com/${repo}/-/merge_requests/${num}`
    : `https://github.com/${repo}/pull/${num}`;

export interface PrWatchServiceShape {
  readonly listWatches: (threadId?: ThreadId) => Effect.Effect<ReadonlyArray<PrWatch>>;
  readonly watch: (input: WatchPrInput) => Effect.Effect<PrWatch, PrWatchError>;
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
}

export class PrWatchService extends Context.Service<PrWatchService, PrWatchServiceShape>()(
  "scuttle/server/PrWatchService",
) {}

export const makePrWatchService = (options?: PrWatchServiceOptions) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const threads = yield* ThreadService.ThreadService;
    const projects = yield* ProjectService.ProjectService;
    const git = yield* GitService.GitService;
    const runner = options?.runner ?? runCommand;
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
                `SELECT ${COLS} FROM pr_watches WHERE thread_id = ? ORDER BY updated_at DESC`,
              )
              .all(threadId)
          : db
              .query<PrWatchRow, []>(`SELECT ${COLS} FROM pr_watches ORDER BY updated_at DESC`)
              .all();
        return rows.map(rowToWatch);
      });

    const resolveTarget = (
      input: {
        readonly threadId?: ThreadId;
        readonly projectId?: ProjectId;
        readonly url?: string;
        readonly repo?: string;
        readonly number?: number;
      },
      opts: { readonly preferSavedWatch: boolean; readonly requireThread: boolean },
    ) =>
      Effect.gen(function* () {
        let cwd: string | undefined;
        let projectId = input.projectId;
        if (input.threadId) {
          const detail = yield* threads.getDetail(input.threadId).pipe(
            Effect.map((d) => d.thread),
            Effect.catch((err) =>
              opts.requireThread ? failWatch("not-found", err.message) : Effect.succeed(null),
            ),
          );
          if (detail) {
            cwd = detail.cwd;
            projectId = detail.projectId;
          }
        } else if (input.projectId) {
          const p = yield* projects.get(input.projectId).pipe(Effect.option);
          cwd = p._tag === "Some" ? p.value.path : undefined;
        }
        const ok = (
          forge: ForgeKind,
          repo: string,
          number: number,
          url: string,
          pid = projectId,
        ) => ({ forge, repo, number, url, projectId: pid, ...(cwd ? { cwd } : {}) });
        if (input.url) {
          const parsed = parsePrUrl(input.url);
          return parsed
            ? ok(parsed.forge, parsed.repo, parsed.number, parsed.url)
            : yield* failWatch("invalid", `Invalid GitHub/GitLab PR URL: "${input.url}".`);
        }
        if (opts.preferSavedWatch && input.threadId) {
          const watches = yield* listWatches(input.threadId);
          const match =
            input.number !== undefined
              ? watches.find((w) => w.number === input.number)
              : (watches.find((w) => w.status === "watching") ?? watches[0]);
          if (match && (!input.repo || input.repo === match.repo))
            return ok(match.forge, match.repo, match.number, match.url, match.projectId);
        }
        const gitStatus = cwd ? yield* git.status(cwd, { github: [], gitlab: [] }) : null;
        const r = gitStatus?.kind === "repo" ? gitStatus.remote : null;
        const inferred =
          r && (r.forge === "github" || r.forge === "gitlab") && r.owner && r.repo
            ? { forge: r.forge, repo: `${r.owner}/${r.repo}` }
            : null;
        if ((input.repo || inferred) && input.number !== undefined) {
          const forge = inferred?.forge ?? "github";
          const repo = input.repo ?? inferred!.repo;
          return ok(forge, repo, input.number, defaultPrUrl(forge, repo, input.number));
        }
        if (cwd && inferred) {
          const res = yield* runner(
            inferred.forge === "gitlab"
              ? ["glab", "mr", "view", "-F", "json"]
              : ["gh", "pr", "view", "--json", "url,number"],
            { cwd, timeoutMs: 20_000 },
          );
          if (res.exitCode === 0) {
            try {
              const raw: unknown = JSON.parse(res.stdout);
              const url =
                typeof raw === "object" && raw !== null
                  ? (Reflect.get(raw, "url") ?? Reflect.get(raw, "web_url"))
                  : null;
              const detected = typeof url === "string" ? parsePrUrl(url) : null;
              if (detected) return ok(detected.forge, detected.repo, detected.number, detected.url);
            } catch {}
          }
        }
        return yield* failWatch(
          "invalid",
          "Provide a PR url, or repo and number, or run from a branch with an open PR.",
        );
      });

    const watch = Effect.fn("PrWatchService.watch")(function* (input: WatchPrInput) {
      const target = yield* resolveTarget(input, { preferSavedWatch: false, requireThread: true });
      const threadDetail = yield* threads.getDetail(input.threadId).pipe(Effect.option);
      if (threadDetail._tag === "Some") {
        const sel = threadDetail.value.thread.modelSelection;
        const blocked = checkAntigravityAutomationByProviderId(
          db,
          sel.providerId,
          sel.providerKind,
          "PR watch wakes",
        );
        if (blocked !== null) return yield* failWatch("invalid", blocked);
      }
      const now = new Date().toISOString();
      const until: PrWatchUntil = input.until ?? "checks";
      const existing = db
        .query<PrWatchRow, [string, string, number]>(
          `SELECT ${COLS} FROM pr_watches WHERE thread_id = ? AND repo = ? AND pr_number = ?`,
        )
        .get(input.threadId, target.repo, target.number);
      const id = existing ? PrWatchId.make(existing.id) : PrWatchId.make(crypto.randomUUID());
      if (existing) {
        db.query(
          "UPDATE pr_watches SET forge = ?, url = ?, until_mode = ?, status = 'watching', last_error = NULL, updated_at = ? WHERE id = ?",
        ).run(target.forge, target.url, until, now, id);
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
      const saved = readWatch(db, id)!;
      eventBus.publishSync({ kind: "prWatch.updated", watch: saved });
      return saved;
    });

    const deleteWatch = (watchId: PrWatchId, threadId: ThreadId): void => {
      db.query("DELETE FROM pr_watches WHERE id = ?").run(watchId);
      eventBus.publishSync({ kind: "prWatch.deleted", watchId, threadId });
    };

    const unwatch = Effect.fn("PrWatchService.unwatch")(function* (watchId: PrWatchId) {
      const existing = readWatch(db, watchId);
      if (!existing) return yield* failWatch("not-found", `PR watch "${watchId}" was not found.`);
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
      const existing = readWatch(db, watchId);
      if (!existing) return yield* failWatch("not-found", `PR watch "${watchId}" was not found.`);
      const detailOpt = yield* threads.getDetail(existing.threadId).pipe(Effect.option);
      const cwd = detailOpt._tag === "Some" ? detailOpt.value.thread.cwd : undefined;
      const snapshot = yield* fetchPrSnapshot(runner, {
        forge: existing.forge,
        repo: existing.repo,
        number: existing.number,
        cwd,
      }).pipe(
        Effect.tapError((err) =>
          Effect.sync(() => recordError(watchId, err.message, new Date().toISOString())),
        ),
        Effect.mapError(mapPollErr),
      );
      if (disposed) return existing;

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

      if (diff.wakeReasons.length > 0 && !disposed) {
        const sel = detailOpt._tag === "Some" ? detailOpt.value.thread.modelSelection : null;
        const blocked = sel
          ? checkAntigravityAutomationByProviderId(
              db,
              sel.providerId,
              sel.providerKind,
              "PR watch wakes",
            )
          : null;
        if (blocked !== null) {
          recordError(watchId, blocked, now);
        } else {
          const prompt = formatWakePrompt(
            existing.lastSnapshot,
            snapshot,
            diff.wakeReasons,
            diff.shouldSettle,
          );
          yield* threads
            .dispatchTurn(existing.threadId, { prompt, mode: "queue" }, { origin: "system" })
            .pipe(
              Effect.catch((err) =>
                Effect.sync(() => recordError(watchId, `Wake failed: ${err.message}`, now)),
              ),
            );
        }
      }
      const updated = readWatch(db, watchId) ?? existing;
      if (!disposed) eventBus.publishSync({ kind: "prWatch.updated", watch: updated });
      return updated;
    });

    const pollAll = Effect.fn("PrWatchService.pollAll")(function* () {
      if (disposed) return [];
      const rows = db
        .query<{ id: string }, []>(
          "SELECT id FROM pr_watches WHERE status = 'watching' ORDER BY updated_at DESC",
        )
        .all();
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
      input: {
        readonly threadId?: ThreadId;
        readonly projectId?: ProjectId;
        readonly url?: string;
        readonly repo?: string;
        readonly number?: number;
      },
      fn: (target: {
        readonly forge: ForgeKind;
        readonly repo: string;
        readonly number: number;
        readonly cwd?: string;
      }) => Effect.Effect<A, PrPollingError>,
    ) =>
      resolveTarget(input, { preferSavedWatch: true, requireThread: false }).pipe(
        Effect.flatMap((t) => fn(t).pipe(Effect.mapError(mapPollErr))),
      );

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
            ...(input.check !== undefined ? { check: input.check } : {}),
            ...(input.tailLines !== undefined ? { tailLines: input.tailLines } : {}),
          }),
        ),
      rerunCi: (input: PrCiLogsInput) =>
        resolveAndRun(input, (t) => rerunFailedChecks(runner, t, input.check)),
    });
  });

export const layer = (options?: PrWatchServiceOptions) =>
  Layer.effect(PrWatchService, makePrWatchService(options));
