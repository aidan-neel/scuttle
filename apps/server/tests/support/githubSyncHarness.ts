import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { AgentIssue, ProjectGithubSync, ServerPushEvent } from "@scuttle/contracts";
import { AgentId, ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GithubIssueSyncService from "../../src/services/GithubIssueSyncService.ts";
import {
  ForgeAccounts,
  type ForgeAccountStore,
  makeForgeAccountStore,
} from "../../src/services/gitForge/forgeAccounts.ts";
import type { CommandRunner } from "../../src/services/gitForge/processRunner.ts";
import { makeAgentIssueOps } from "../../src/services/agent/agentIssueOps.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { listIssues } from "../../src/services/agent/agentWorkStore.ts";
import { AgentServiceError } from "../../src/services/agent/errors.ts";
import { cliRunnerFor, FakeGithub } from "./fakeGithub.ts";

export const START_MS = Date.parse("2026-06-01T12:00:00Z");
export const MINUTE = 60_000;

export interface Harness {
  readonly db: Database;
  readonly accounts: ForgeAccountStore;
  readonly gh: FakeGithub;
  readonly events: ServerPushEvent[];
  readonly remotes: Map<string, string>;
  readonly clock: { ms: number };
  readonly runner: CommandRunner;
  readonly runnerCalls: Array<ReadonlyArray<string>>;
  readonly restart: () => Promise<void>;
  readonly run: <A, E>(
    effect: Effect.Effect<A, E, GithubIssueSyncService.GithubIssueSyncService>,
  ) => Promise<A>;
  readonly project: (id: string, path: string, remote?: string) => ProjectId;
  readonly agent: (id: string, projectId: string, createdAt: string) => AgentId;
  readonly issues: (agentId: string) => ReadonlyArray<AgentIssue>;
  readonly status: (projectId: string) => Promise<ProjectGithubSync>;
  readonly advance: (ms: number) => void;
  readonly tick: (rounds?: number) => Promise<void>;
  readonly dispose: () => Promise<void>;
}

const MODEL = JSON.stringify({ providerId: "claude", providerKind: "claude", model: "m" });

export const makeHarness = (
  options: {
    readonly owner?: string;
    readonly repo?: string;
    readonly withLogin?: boolean;
    readonly cli?: boolean;
    readonly runner?: CommandRunner;
    readonly service?: GithubIssueSyncService.GithubIssueSyncOptions;
  } = {},
): Harness => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  const gh = new FakeGithub(options.owner ?? "acme", options.repo ?? "widgets");
  const events: ServerPushEvent[] = [];
  const remotes = new Map<string, string>();
  const clock = { ms: START_MS };
  const runnerCalls: Array<ReadonlyArray<string>> = [];
  const runner: CommandRunner =
    options.runner ??
    (options.cli === true ? cliRunnerFor(gh, runnerCalls) : undefined) ??
    ((argv) => {
      runnerCalls.push(argv);
      return Effect.succeed({ exitCode: 1, stdout: "", stderr: "not installed", timedOut: false });
    });
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-gh-sync-"));
  const accounts = makeForgeAccountStore({ db, dataDir });
  if (options.withLogin !== false) {
    accounts.save({
      forge: "github",
      host: "github.com",
      authSource: "token",
      token: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      username: "octo",
      displayName: null,
      avatarUrl: null,
      scopes: [],
    });
  }

  const build = () => {
    const sqlite = Layer.succeed(Sqlite.SqliteDatabase, {
      db,
      ping: () => Effect.succeed(true),
    });
    const bus = EventBus.layer;
    const service = GithubIssueSyncService.layer({
      runner,
      fetch: gh.fetch,
      readRemotes: (cwd) =>
        Effect.succeed(
          remotes.has(cwd) ? new Map([["origin", remotes.get(cwd)!]]) : new Map<string, string>(),
        ),
      now: () => clock.ms,
      random: () => 0.5,
      enablePolling: false,
      ...options.service,
    }).pipe(
      Layer.provide(sqlite),
      Layer.provide(bus),
      Layer.provide(Layer.succeed(ForgeAccounts, accounts)),
    );
    return ManagedRuntime.make(Layer.mergeAll(service, bus));
  };
  let current = build();
  const subscribe = () =>
    current.runPromise(
      Effect.gen(function* () {
        const bus = yield* EventBus.EventBus;
        bus.subscribe((event) => events.push(event));
      }),
    );
  const ready = subscribe();

  const run = async <A, E>(
    effect: Effect.Effect<A, E, GithubIssueSyncService.GithubIssueSyncService>,
  ): Promise<A> => {
    await ready;
    return current.runPromise(effect);
  };

  return {
    db,
    accounts,
    gh,
    events,
    remotes,
    clock,
    runner,
    runnerCalls,
    run,
    restart: async () => {
      await current.dispose();
      current = build();
      await subscribe();
    },
    project: (id, path, remote = `https://github.com/${gh.owner}/${gh.repo}.git`) => {
      const iso = new Date(START_MS).toISOString();
      db.prepare(
        "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, ?, ?, 1, 'main', ?, ?)",
      ).run(id, id, path, iso, iso);
      remotes.set(path, remote);
      return ProjectId.make(id);
    },
    agent: (id, projectId, createdAt) => {
      db.prepare(
        "INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at) VALUES (?, ?, 'p', 't', 'local', 'main', '/tmp', 'claude', 'claude', 'm', '{\"kind\":\"idle\"}', ?, ?)",
      ).run(`thread-${id}`, projectId, createdAt, createdAt);
      db.prepare(
        "INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(id, projectId, id, `thread-${id}`, MODEL, createdAt, createdAt);
      return AgentId.make(id);
    },
    issues: (agentId) => listIssues(db, agentId),
    status: (projectId) =>
      run(
        Effect.gen(function* () {
          const service = yield* GithubIssueSyncService.GithubIssueSyncService;
          return yield* service.get(ProjectId.make(projectId));
        }),
      ),
    advance: (ms) => {
      clock.ms += ms;
    },
    tick: async (rounds = 1) => {
      for (let i = 0; i < rounds; i += 1) {
        await run(
          Effect.gen(function* () {
            const service = yield* GithubIssueSyncService.GithubIssueSyncService;
            yield* service.runDue();
          }),
        );
      }
    },
    dispose: () => current.dispose(),
  };
};

export const syncNow = (h: Harness, projectId: string) =>
  h.run(
    Effect.gen(function* () {
      const service = yield* GithubIssueSyncService.GithubIssueSyncService;
      return yield* service.syncNow(ProjectId.make(projectId));
    }),
  );

export const setEnabled = (h: Harness, projectId: string, enabled: boolean) =>
  h.run(
    Effect.gen(function* () {
      const service = yield* GithubIssueSyncService.GithubIssueSyncService;
      return yield* service.setEnabled(ProjectId.make(projectId), enabled);
    }),
  );

export const syncRows = (h: Harness, sql: string): ReadonlyArray<Record<string, unknown>> =>
  h.db.query<Record<string, unknown>, []>(sql).all();

export const makeIssueOps = (h: Harness, sentPrompts?: string[]) => {
  const eventBus = {
    publish: () => Effect.void,
    publishSync: (event: ServerPushEvent) => {
      h.events.push(event);
    },
    subscribe: () => () => {},
  };
  return makeAgentIssueOps({
    db: h.db,
    eventBus,
    git: {} as never,
    runner: h.runner,
    fetch: h.gh.fetch,
    accounts: h.accounts,
    requireAgent: (id) =>
      Effect.sync(() => readAgentById(h.db, id)).pipe(
        Effect.flatMap((agent) =>
          agent === null
            ? Effect.fail(new AgentServiceError({ reason: "not-found", detail: "missing" }))
            : Effect.succeed(agent),
        ),
      ),
    sendAgentTurn: (_agentId, input) => {
      sentPrompts?.push(input.prompt);
      return Effect.fail(new AgentServiceError({ reason: "rejected", detail: "no turns" }));
    },
  });
};
