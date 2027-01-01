import { Database } from "bun:sqlite";
import { unlimitedRuns } from "./unlimitedRuns.ts";
import { unusedThreadHost } from "./unusedThreadHost.ts";
import type { Project } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import {
  ForgeAccounts,
  type ForgeAccountStore,
  type StoredForgeAccount,
} from "../../src/services/gitForge/forgeAccounts.ts";
import type { FetchFn } from "../../src/services/gitForge/forgeHttp.ts";
import type { CommandRunner } from "../../src/services/gitForge/processRunner.ts";
import * as GitService from "../../src/services/GitService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as PrWatchService from "../../src/services/PrWatchService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";

export const TOKEN = "secret-oauth-token-1234567890";
export const HEAD = "abc1234567890";
export const PR_URL = "https://github.com/acme/widgets/pull/42";
export const PROJECT_ID = ProjectId.make("proj-gh-http");
export const API = "https://api.github.com/repos/acme/widgets";

export const githubAccount = (host = "github.com"): StoredForgeAccount => ({
  forge: "github",
  host,
  authSource: "oauth",
  token: TOKEN,
  username: "octo",
  displayName: null,
  avatarUrl: null,
  scopes: ["repo"],
});

export interface SeenRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

export interface Route {
  readonly method: string;
  readonly match: RegExp;
  readonly when?: (request: SeenRequest) => boolean;
  readonly reply: (request: SeenRequest) => Response;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const graphqlQuery = (request: SeenRequest): string =>
  typeof request.body === "object" && request.body !== null && "query" in request.body
    ? String(request.body.query)
    : "";

export const graphqlRoute = (needle: string, reply: (request: SeenRequest) => Response): Route => ({
  method: "POST",
  match: /^https:\/\/api\.github\.com\/graphql$/,
  when: (request) => graphqlQuery(request).includes(needle),
  reply,
});

export const githubPr = (overrides: Record<string, unknown> = {}) => ({
  data: {
    repository: {
      pullRequest: {
        number: 42,
        author: { login: "octo" },
        title: "feat: add PR watch",
        url: PR_URL,
        state: "OPEN",
        isDraft: false,
        headRefOid: HEAD,
        headRefName: "feat/pr",
        baseRefName: "main",
        mergeable: "MERGEABLE",
        reviewDecision: "CHANGES_REQUESTED",
        updatedAt: "2026-12-02T00:00:00Z",
        commits: {
          nodes: [
            {
              commit: {
                statusCheckRollup: {
                  contexts: {
                    nodes: [
                      {
                        name: "typecheck",
                        status: "COMPLETED",
                        conclusion: "SUCCESS",
                        detailsUrl: "https://github.com/acme/widgets/actions/runs/9001/job/71",
                      },
                      {
                        name: "test",
                        status: "COMPLETED",
                        conclusion: "FAILURE",
                        detailsUrl: "https://github.com/acme/widgets/actions/runs/9002/job/88",
                      },
                      { context: "ci/legacy", state: "PENDING", targetUrl: "https://ci.test/1" },
                    ],
                  },
                },
              },
            },
          ],
        },
        comments: {
          nodes: [
            {
              id: "IC_1",
              author: { login: "rev" },
              body: "Looks close.",
              createdAt: "2026-12-01T00:00:00Z",
              url: `${PR_URL}#issuecomment-1`,
            },
          ],
        },
        reviews: {
          nodes: [
            {
              id: "PRR_1",
              author: { login: "lead" },
              body: "",
              state: "CHANGES_REQUESTED",
              submittedAt: "2026-12-01T06:00:00Z",
            },
          ],
        },
        ...overrides,
      },
    },
  },
});

export const snapshotRoutes = (pr: Record<string, unknown> = {}): ReadonlyArray<Route> => [
  graphqlRoute("statusCheckRollup", () => json(githubPr(pr))),
  {
    method: "GET",
    match: /\/repos\/acme\/widgets\/pulls\/42\/comments\?per_page=100$/,
    reply: () =>
      json([
        {
          id: 501,
          user: { login: "rev" },
          body: "Rename this.",
          path: "src/a.ts",
          line: 3,
          created_at: "2026-12-01T03:00:00Z",
          html_url: `${PR_URL}#discussion_r501`,
        },
      ]),
  },
];

export const ghMissing: CommandRunner = () =>
  Effect.succeed({ exitCode: 127, stdout: "", stderr: "gh: command not found", timedOut: false });

const memoryAccounts = (account: StoredForgeAccount | null): ForgeAccountStore => {
  let current = account;
  return {
    get: (forge) => (current?.forge === forge ? current : null),
    list: () => (current ? [current] : []),
    save: (next) => {
      current = next;
    },
    remove: () => {
      current = null;
    },
  };
};

const toRecord = (headers: RequestInit["headers"]): Record<string, string> =>
  Object.fromEntries(new Headers(headers).entries());

export const withGithubHttp = async (
  options: {
    readonly routes: ReadonlyArray<Route>;
    readonly account?: StoredForgeAccount | null;
    readonly runner?: CommandRunner;
    readonly projectPath?: string;
  },
  fn: (h: {
    readonly svc: PrWatchService.PrWatchService["Service"];
    readonly run: <A, E>(e: Effect.Effect<A, E>) => Promise<A>;
    readonly requests: ReadonlyArray<SeenRequest>;
    readonly cliCalls: ReadonlyArray<ReadonlyArray<string>>;
  }) => Promise<void>,
) => {
  const requests: SeenRequest[] = [];
  const cliCalls: Array<ReadonlyArray<string>> = [];
  const fetch: FetchFn = async (url, init) => {
    const raw = typeof init?.body === "string" ? init.body : null;
    const request: SeenRequest = {
      method: init?.method ?? "GET",
      url,
      headers: toRecord(init?.headers),
      body: raw === null ? null : JSON.parse(raw),
    };
    requests.push(request);
    const route = options.routes.find(
      (r) => r.method === request.method && r.match.test(url) && (r.when?.(request) ?? true),
    );
    return route ? route.reply(request) : json({ message: `no route for ${url}` }, 599);
  };
  const baseRunner = options.runner ?? ghMissing;
  const runner: CommandRunner = (argv, opts) => {
    cliCalls.push(argv);
    return baseRunner(argv, opts);
  };

  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const now = new Date().toISOString();
  const project: Project = {
    id: PROJECT_ID,
    name: "widgets",
    path: options.projectPath ?? "/tmp/widgets",
    isGitRepo: true,
    isScratch: false,
    defaultBranch: "main",
    createdAt: now,
    updatedAt: now,
  };
  const layer = PrWatchService.layer({ runner, fetch, enablePolling: false }).pipe(
    Layer.provide(Layer.succeed(Sqlite.SqliteDatabase, { db, ping: () => Effect.succeed(true) })),
    Layer.provide(EventBus.layer),
    Layer.provide(
      Layer.mock(ThreadService.ThreadService, {
        localThreadHost: unusedThreadHost,
        runs: unlimitedRuns,
        turnState: () => "free",
      }),
    ),
    Layer.provide(
      Layer.mock(ProjectService.ProjectService, { get: () => Effect.succeed(project) }),
    ),
    Layer.provide(GitService.layer),
    Layer.provide(
      Layer.succeed(
        ForgeAccounts,
        memoryAccounts(options.account === undefined ? githubAccount() : options.account),
      ),
    ),
  );
  const runtime = ManagedRuntime.make(layer);
  try {
    const svc = await runtime.runPromise(PrWatchService.PrWatchService);
    await fn({ svc, run: (e) => runtime.runPromise(e), requests, cliCalls });
  } finally {
    await runtime.dispose();
  }
};
