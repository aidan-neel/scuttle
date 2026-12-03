import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const GithubRepoRef = Schema.Struct({
  host: Schema.String,
  owner: Schema.String,
  repo: Schema.String,
});
export type GithubRepoRef = typeof GithubRepoRef.Type;

export const GithubIssueField = Schema.Literals(["title", "description", "labels"]);
export type GithubIssueField = typeof GithubIssueField.Type;

export const GithubIssueGoneReason = Schema.Literals(["deleted", "transferred", "replaced"]);
export type GithubIssueGoneReason = typeof GithubIssueGoneReason.Type;

export const GithubIssueRemoteVersion = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  labels: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type GithubIssueRemoteVersion = typeof GithubIssueRemoteVersion.Type;

export const GithubIssueLink = Schema.Struct({
  host: Schema.String,
  owner: Schema.String,
  repo: Schema.String,
  number: Schema.Number,
  nodeId: Schema.optionalKey(Schema.String),
  remoteState: Schema.Literals(["open", "closed"]),
  closeReason: Schema.optionalKey(Schema.Literals(["completed", "not_planned", "duplicate"])),
  lastSyncedAt: Schema.String,
  gone: Schema.optionalKey(Schema.Struct({ at: Schema.String, reason: GithubIssueGoneReason })),
  remote: Schema.optionalKey(GithubIssueRemoteVersion),
});
export type GithubIssueLink = typeof GithubIssueLink.Type;

export const GithubSyncStatus = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["not-github"]),
    reason: Schema.Literals(["not-a-repo", "no-remote", "other-forge"]),
  }),
  Schema.Struct({ kind: Schema.Literals(["checking"]) }),
  Schema.Struct({ kind: Schema.Literals(["off"]), repo: Schema.optionalKey(GithubRepoRef) }),
  Schema.Struct({ kind: Schema.Literals(["no-agent"]), repo: GithubRepoRef }),
  Schema.Struct({
    kind: Schema.Literals(["waiting-login"]),
    repo: GithubRepoRef,
    detail: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literals(["importing"]),
    repo: GithubRepoRef,
    imported: Schema.Number,
    estimatedTotal: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    kind: Schema.Literals(["synced"]),
    repo: GithubRepoRef,
    lastSyncedAt: Schema.String,
    nextCheckAt: Schema.optionalKey(Schema.String),
    openCount: Schema.Number,
    goneCount: Schema.Number,
    divergedCount: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literals(["error"]),
    repo: GithubRepoRef,
    code: Schema.Literals([
      "rate-limited",
      "not-found",
      "forbidden",
      "issues-disabled",
      "network",
      "server",
      "invalid-response",
    ]),
    detail: Schema.String,
    retryAt: Schema.optionalKey(Schema.String),
    lastSyncedAt: Schema.optionalKey(Schema.String),
  }),
]);
export type GithubSyncStatus = typeof GithubSyncStatus.Type;

export const ProjectGithubSync = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
  status: GithubSyncStatus,
});
export type ProjectGithubSync = typeof ProjectGithubSync.Type;

export const SetGithubSyncInput = Schema.Struct({ enabled: Schema.Boolean });
export type SetGithubSyncInput = typeof SetGithubSyncInput.Type;

export const AcceptGithubVersionInput = Schema.Struct({
  fields: Schema.optionalKey(Schema.Array(GithubIssueField)),
});
export type AcceptGithubVersionInput = typeof AcceptGithubVersionInput.Type;

export const GithubSyncUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["github.sync.updated"]),
  sync: ProjectGithubSync,
});
