import type { Database } from "bun:sqlite";
import type { Agent, AgentIssue } from "@scuttle/contracts";
import { AgentIssueId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as GitService from "../GitService.ts";
import { makeForgeAccountStore } from "../gitForge/forgeAccounts.ts";
import { detectCli } from "../gitForge/forgeCli.ts";
import type { FetchFn } from "../gitForge/forgeHttp.ts";
import type { KnownForgeHosts } from "../gitForge/gitParse.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { forgeCall } from "../gitForge/pullRequests.ts";
import { chooseTransport } from "../gitForge/repoOps.ts";
import { insertIssue, listIssues, readIssueByKey, updateIssueRow } from "./agentWorkStore.ts";
import { formatIssueLink } from "./agentLinks.ts";
import { AgentServiceError } from "./errors.ts";

const GitlabIssue = Schema.Struct({
  iid: Schema.Number,
  title: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  web_url: Schema.String,
  labels: Schema.Array(Schema.String),
});

interface ParsedRemoteIssue {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly labels: ReadonlyArray<string>;
  readonly externalUrl: string;
}

const repoPath = (owner: string, repo: string): string =>
  `projects/${encodeURIComponent(`${owner}/${repo}`)}`;

export const syncForgeIssuesForAgent = Effect.fn("AgentService.syncForgeIssues")(function* (deps: {
  readonly db: Database;
  readonly git: GitService.GitService["Service"];
  readonly runner: CommandRunner;
  readonly fetch: FetchFn;
  readonly agent: Agent;
}) {
  const accounts = makeForgeAccountStore(deps.db);
  const stored = accounts.list();
  const known: KnownForgeHosts = {
    github: stored.filter((a) => a.forge === "github").map((a) => a.host),
    gitlab: stored.filter((a) => a.forge === "gitlab").map((a) => a.host),
  };

  const status = yield* deps.git.status(deps.agent.projectPath, known);
  if (status.kind !== "repo" || status.remote === null) {
    return yield* new AgentServiceError({
      reason: "invalid",
      detail: "Project is not a Git repository with a configured remote.",
    });
  }

  const remote = status.remote;
  if (
    (remote.forge !== "github" && remote.forge !== "gitlab") ||
    remote.host === null ||
    remote.owner === null ||
    remote.repo === null
  ) {
    return yield* new AgentServiceError({
      reason: "invalid",
      detail: `Remote "${remote.name}" is not a GitHub or GitLab repository.`,
    });
  }

  const forge = remote.forge;
  if (forge === "github") {
    return yield* new AgentServiceError({
      reason: "rejected",
      detail:
        "GitHub issues sync automatically. Use POST /api/projects/:projectId/github-issues/sync to sync now.",
    });
  }
  const cli = yield* detectCli(deps.runner, forge);
  const transport = chooseTransport({
    forge,
    host: remote.host,
    cwd: deps.agent.projectPath,
    cli,
    stored: accounts.get(forge),
    runner: deps.runner,
    fetch: deps.fetch,
  });

  if (transport === null) {
    return yield* new AgentServiceError({
      reason: "rejected",
      detail: `No GitLab credential configured for ${remote.host}.`,
    });
  }

  const base = repoPath(remote.owner, remote.repo);
  const items: ParsedRemoteIssue[] = [];

  const payload = yield* forgeCall(
    transport,
    "GET",
    `${base}/issues?state=opened&per_page=50`,
  ).pipe(
    Effect.mapError((err) => new AgentServiceError({ reason: "rejected", detail: err.detail })),
  );
  const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(GitlabIssue))(payload).pipe(
    Effect.mapError(
      () =>
        new AgentServiceError({
          reason: "rejected",
          detail: "GitLab returned an unexpected issues response.",
        }),
    ),
  );
  for (const issue of decoded) {
    items.push({
      key: `GL-${issue.iid}`,
      title: issue.title,
      description: issue.description ?? "",
      labels: [...issue.labels],
      externalUrl: issue.web_url,
    });
  }

  const now = new Date().toISOString();
  const upserted: AgentIssue[] = [];
  for (const remoteIssue of items) {
    const existing = readIssueByKey(deps.db, deps.agent.id, remoteIssue.key);
    if (existing) {
      const next: AgentIssue = {
        ...existing,
        title: remoteIssue.title,
        description: remoteIssue.description,
        labels: remoteIssue.labels,
        externalUrl: remoteIssue.externalUrl,
        updatedAt: now,
      };
      updateIssueRow(deps.db, next);
      upserted.push(next);
    } else {
      const id = AgentIssueId.make(crypto.randomUUID());
      const created: AgentIssue = {
        id,
        agentId: deps.agent.id,
        key: remoteIssue.key,
        link: formatIssueLink(remoteIssue.key, id),
        title: remoteIssue.title,
        description: remoteIssue.description,
        state: "backlog",
        priority: "normal",
        assignee: { kind: "unassigned" },
        createdBy: "user",
        labels: remoteIssue.labels,
        externalUrl: remoteIssue.externalUrl,
        createdAt: now,
        updatedAt: now,
      };
      insertIssue(deps.db, created);
      upserted.push(created);
    }
  }

  return { upserted, all: listIssues(deps.db, deps.agent.id) };
});
