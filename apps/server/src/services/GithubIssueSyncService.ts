import type { AcceptGithubVersionInput, AgentIssue, ProjectGithubSync } from "@scuttle/contracts";
import type { AgentId, AgentIssueId, ProjectId } from "@scuttle/shared/ids";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Sqlite from "../persistence/Sqlite.ts";
import { makeAgentIssueGithubOps } from "./githubSync/acceptVersion.ts";
import { GithubSyncError } from "./githubSync/errors.ts";

export { GithubSyncError } from "./githubSync/errors.ts";
import * as EventBus from "./EventBus.ts";
import { makeForgeAccountStore } from "./gitForge/forgeAccounts.ts";
import { type CliDetection, detectCli } from "./gitForge/forgeCli.ts";
import type { FetchFn } from "./gitForge/forgeHttp.ts";
import { type CommandRunner, runCommand } from "./gitForge/processRunner.ts";
import { chooseTransport } from "./gitForge/repoOps.ts";
import { deleteOrphanLinks, type RepoKey } from "./githubSync/linkStore.ts";
import { deferredPatch, failurePatch, jitter, successPatch } from "./githubSync/schedule.ts";
import { readGitRemotes, type ReadRemotes, resolveGithubRepo } from "./githubSync/remote.ts";
import { toProjectSync } from "./githubSync/statusView.ts";
import {
  ensureSyncRows,
  hostRatePause,
  listDueSync,
  patchSync,
  primaryAgentId,
  projectHasRecentActivity,
  readSync,
  requireSync,
  type SyncPatch,
  type SyncRecord,
} from "./githubSync/syncStore.ts";
import { type RunContext, type RunResult, runSyncPass, SyncFailure } from "./githubSync/syncRun.ts";

export interface GithubIssueSyncOptions {
  readonly runner?: CommandRunner;
  readonly fetch?: FetchFn;
  readonly readRemotes?: ReadRemotes;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly enablePolling?: boolean;
  readonly tickMs?: number;
  readonly startupDelayMs?: number;
  readonly activeIntervalMs?: number;
  readonly idleIntervalMs?: number;
  readonly maxConcurrent?: number;
}

interface GithubIssueSyncShape {
  readonly list: () => Effect.Effect<ReadonlyArray<ProjectGithubSync>>;
  readonly get: (projectId: ProjectId) => Effect.Effect<ProjectGithubSync, GithubSyncError>;
  readonly setEnabled: (
    projectId: ProjectId,
    enabled: boolean,
  ) => Effect.Effect<ProjectGithubSync, GithubSyncError>;
  readonly syncNow: (projectId: ProjectId) => Effect.Effect<ProjectGithubSync, GithubSyncError>;
  readonly acceptGithubVersion: (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: AcceptGithubVersionInput,
  ) => Effect.Effect<AgentIssue, GithubSyncError>;
  readonly runDue: () => Effect.Effect<number>;
}

export class GithubIssueSyncService extends Context.Service<
  GithubIssueSyncService,
  GithubIssueSyncShape
>()("scuttle/server/GithubIssueSyncService") {}

const MIN = 60_000;
const NOT_GITHUB_RECHECK_MS = 10 * MIN;
const NO_AGENT_RECHECK_MS = 2 * MIN;
const LOGIN_RECHECK_MS = 2 * MIN;
const MANUAL_COOLDOWN_MS = 5_000;
const ACTIVE_WINDOW_MS = 15 * MIN;
const CLI_CACHE_MS = MIN;

const iso = (ms: number): string => new Date(ms).toISOString();
const repoKeyOf = (repo: RepoKey): string => `${repo.host}/${repo.owner}/${repo.repo}`;
const sameRepo = (a: RepoKey | null, b: RepoKey): boolean =>
  a !== null && a.host === b.host && a.owner === b.owner && a.repo === b.repo;

const makeGithubIssueSyncService = (options: GithubIssueSyncOptions = {}) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const eventBus = yield* EventBus.EventBus;
    const runner = options.runner ?? runCommand;
    const readRemotes = options.readRemotes ?? readGitRemotes();
    const fetchFn: FetchFn = options.fetch ?? ((input, init) => fetch(input, init));
    const now = options.now ?? Date.now;
    const random = options.random ?? Math.random;
    const activeIntervalMs = options.activeIntervalMs ?? MIN;
    const idleIntervalMs = options.idleIntervalMs ?? 5 * MIN;
    const maxConcurrent = options.maxConcurrent ?? 2;
    const accounts = makeForgeAccountStore(db);
    const inFlight = new Set<string>();
    const lastManual = new Map<string, number>();
    let cliCache: { readonly at: number; readonly value: CliDetection } | null = null;
    let disposed = false;

    yield* Effect.acquireRelease(Effect.void, () =>
      Effect.sync(() => {
        disposed = true;
      }),
    );

    const publishStatus = (projectId: string): void => {
      const record = readSync(db, projectId);
      if (record !== null) {
        eventBus.publishSync({ kind: "github.sync.updated", sync: toProjectSync(db, record) });
      }
    };

    const setSync = (projectId: string, patch: SyncPatch): void => {
      patchSync(db, projectId, patch, iso(now()));
      publishStatus(projectId);
    };

    const cliFor = Effect.fn("GithubIssueSync.cliFor")(function* () {
      const at = now();
      if (cliCache !== null && at - cliCache.at < CLI_CACHE_MS) return cliCache.value;
      const value = yield* detectCli(runner, "github");
      cliCache = { at, value };
      return value;
    });

    const resetCursor = (projectId: string, patch: SyncPatch): void => {
      patchSync(
        db,
        projectId,
        {
          ...patch,
          fullDone: false,
          fullStartedAt: null,
          fullCursor: null,
          fullImported: 0,
          openEstimate: null,
          lastFullAt: null,
          since: null,
          probeEtag: null,
          lastSyncedAt: null,
          consecutiveFailures: 0,
        },
        iso(now()),
      );
    };

    const afterSuccess = (record: SyncRecord, result: RunResult): void => {
      const at = now();
      const active = projectHasRecentActivity(db, record.projectId, iso(at - ACTIVE_WINDOW_MS));
      const interval = active ? activeIntervalMs : idleIntervalMs;
      setSync(record.projectId, successPatch(record, result, interval, { at, random }));
    };

    const recordPassFailure = Effect.fn("GithubIssueSync.recordPassFailure")(function* (
      latest: SyncRecord,
      cause: Cause.Cause<unknown>,
    ) {
      const failure = cause.reasons
        .map((reason) => (reason._tag === "Fail" ? reason.error : null))
        .find((error) => error instanceof SyncFailure);
      if (failure === undefined) {
        yield* Effect.logWarning(
          `GitHub issue sync failed for project ${latest.projectId}: ${Cause.pretty(cause)}`,
        );
      }

      const reported =
        failure ??
        new SyncFailure({
          code: "server",
          detail: "GitHub sync hit an unexpected error. It retries by itself.",
          loginExpired: false,
          retryAtMs: null,
        });
      setSync(latest.projectId, failurePatch(latest, reported, { at: now(), random }));
    });

    const runPass = Effect.fn("GithubIssueSync.runPass")(function* (
      projectId: string,
      projectPath: string,
      agentId: string,
      repo: RepoKey,
      manual: boolean,
    ) {
      const cli = yield* cliFor();
      const transport = chooseTransport({
        forge: "github",
        host: repo.host,
        cwd: projectPath,
        cli,
        stored: accounts.get("github"),
        runner,
        fetch: fetchFn,
      });
      if (transport === null) {
        setSync(projectId, {
          statusKind: "waiting-login",
          statusDetail: `No GitHub login for ${repo.host}. Run \`gh auth login\` or connect GitHub in Settings → Git.`,
          nextAttemptAt: iso(now() + jitter(LOGIN_RECHECK_MS, random)),
        });
        return;
      }

      const runContext: RunContext = {
        db,
        transport,
        nowMs: now,
        projectId,
        agentId,
        repo,
        publish: (issue) => eventBus.publishSync({ kind: "agent.issue.upserted", issue }),
        progress: () => publishStatus(projectId),
        shouldContinue: () => !disposed && readSync(db, projectId)?.enabled === true,
      };
      const exit = yield* Effect.exit(
        runSyncPass(runContext, readSync(db, projectId)!, { forceFull: manual }),
      );

      const latest = readSync(db, projectId);
      if (latest === null) return;
      if (!latest.enabled) {
        setSync(projectId, { statusKind: "off", nextAttemptAt: null });
        return;
      }
      if (Exit.isSuccess(exit)) {
        afterSuccess(latest, exit.value);
        return;
      }
      if (Cause.hasInterruptsOnly(exit.cause)) return;
      yield* recordPassFailure(latest, exit.cause);
    });

    const syncProject = Effect.fn("GithubIssueSync.syncProject")(function* (
      projectId: string,
      manual: boolean,
    ) {
      const project = db
        .query<{ readonly path: string }, [string]>("SELECT path FROM projects WHERE id = ?")
        .get(projectId);
      if (project === null) return;
      const record = requireSync(db, projectId, iso(now()));
      if (!record.enabled) return;
      const known = {
        github: accounts
          .list()
          .filter((a) => a.forge === "github")
          .map((a) => a.host),
        gitlab: [],
      };
      const resolved = yield* resolveGithubRepo(readRemotes, project.path, known);
      if (resolved.kind === "not-github") {
        setSync(projectId, {
          statusKind: "not-github",
          statusCode: resolved.reason,
          statusDetail: null,
          repo: null,
          nextAttemptAt: iso(now() + NOT_GITHUB_RECHECK_MS),
        });
        return;
      }
      const repo = resolved.repo;
      const agentId = primaryAgentId(db, projectId);
      if (!sameRepo(record.repo, repo) || (agentId !== null && record.agentId !== agentId)) {
        resetCursor(projectId, { repo, agentId });
      }
      if (agentId === null) {
        setSync(projectId, {
          statusKind: "no-agent",
          statusDetail: null,
          nextAttemptAt: iso(now() + jitter(NO_AGENT_RECHECK_MS, random)),
        });
        return;
      }
      deleteOrphanLinks(db, projectId);
      const pausedUntil = hostRatePause(db, repo.host, iso(now()));
      if (pausedUntil !== null) {
        setSync(projectId, deferredPatch(pausedUntil, random));
        return;
      }
      const lockKey = repoKeyOf(repo);
      if (inFlight.has(lockKey)) return;
      inFlight.add(lockKey);
      yield* runPass(projectId, project.path, agentId, repo, manual).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            inFlight.delete(lockKey);
          }),
        ),
      );
    });

    const requireProject = (projectId: ProjectId): Effect.Effect<SyncRecord, GithubSyncError> =>
      Effect.suspend(() => {
        const exists = db
          .query<{ readonly id: string }, [string]>("SELECT id FROM projects WHERE id = ?")
          .get(projectId);
        return exists === null
          ? Effect.fail(
              new GithubSyncError({
                reason: "not-found",
                detail: `Project "${projectId}" was not found.`,
              }),
            )
          : Effect.succeed(requireSync(db, projectId, iso(now())));
      });

    const view = (projectId: string): ProjectGithubSync =>
      toProjectSync(db, readSync(db, projectId)!);

    const get = Effect.fn("GithubIssueSync.get")(function* (projectId: ProjectId) {
      yield* requireProject(projectId);
      return view(projectId);
    });

    const list = () =>
      Effect.sync(() => {
        ensureSyncRows(db, iso(now()));
        const ids = db
          .query<{ readonly project_id: string }, []>("SELECT project_id FROM github_issue_sync")
          .all();
        return ids.map((row) => view(row.project_id));
      });

    const setEnabled = Effect.fn("GithubIssueSync.setEnabled")(function* (
      projectId: ProjectId,
      enabled: boolean,
    ) {
      yield* requireProject(projectId);
      setSync(
        projectId,
        enabled
          ? { enabled: true, statusKind: "pending", nextAttemptAt: null, consecutiveFailures: 0 }
          : { enabled: false, statusKind: "off", nextAttemptAt: null },
      );
      return view(projectId);
    });

    const syncNow = Effect.fn("GithubIssueSync.syncNow")(function* (projectId: ProjectId) {
      yield* requireProject(projectId);
      const at = now();
      const previous = lastManual.get(projectId);
      if (previous !== undefined && at - previous < MANUAL_COOLDOWN_MS) return view(projectId);
      lastManual.set(projectId, at);
      yield* syncProject(projectId, true);
      return view(projectId);
    });

    const runDue = Effect.fn("GithubIssueSync.runDue")(function* () {
      if (disposed) return 0;
      ensureSyncRows(db, iso(now()));
      const due = listDueSync(db, iso(now()), maxConcurrent * 2);
      yield* Effect.forEach(
        due,
        (record) =>
          syncProject(record.projectId, false).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(
                `GitHub issue sync failed for project ${record.projectId}: ${Cause.pretty(cause)}`,
              ),
            ),
          ),
        { concurrency: maxConcurrent, discard: true },
      );
      return due.length;
    });

    if (options.enablePolling ?? false) {
      const tick = Duration.millis(options.tickMs ?? 15_000);
      yield* Effect.sleep(
        Duration.millis(options.startupDelayMs ?? 10_000 + Math.round(random() * 10_000)),
      ).pipe(
        Effect.andThen(
          runDue().pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(`GitHub issue sync tick failed: ${Cause.pretty(cause)}`),
            ),
            Effect.repeat(Schedule.spaced(tick)),
          ),
        ),
        Effect.forkScoped,
      );
    }

    const accept = makeAgentIssueGithubOps({
      db,
      publish: (issue) => eventBus.publishSync({ kind: "agent.issue.upserted", issue }),
      now,
    });

    return GithubIssueSyncService.of({
      list,
      get,
      setEnabled,
      syncNow,
      acceptGithubVersion: accept,
      runDue,
    });
  });

export const layer = (options?: GithubIssueSyncOptions) =>
  Layer.effect(GithubIssueSyncService, makeGithubIssueSyncService(options));
