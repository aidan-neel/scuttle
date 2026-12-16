import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { CloudProjectId } from "./cloud.ts";
import { WorkspacePath } from "./environment.ts";

export const ProjectTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("id"), projectId: ProjectId }),
  Schema.Struct({
    kind: Schema.Literal("cwd"),
    cwd: WorkspacePath,
    create: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("scratch") }),
  Schema.Struct({
    kind: Schema.Literal("git-remote"),
    cloudProjectId: Schema.NullOr(CloudProjectId),
  }),
]);
export type ProjectTarget = typeof ProjectTarget.Type;

export const ProjectCandidate = Schema.Struct({
  id: ProjectId,
  name: Schema.String,
  path: Schema.String,
  defaultBranch: Schema.optionalKey(Schema.String),
  cloudProjectId: Schema.NullOr(CloudProjectId),
  isScratch: Schema.Boolean,
});
export type ProjectCandidate = typeof ProjectCandidate.Type;

export const ResolveProjectInput = Schema.Struct({
  target: ProjectTarget,
});
export type ResolveProjectInput = typeof ResolveProjectInput.Type;

export const ProjectMatchSource = Schema.Literals([
  "id",
  "cwd",
  "cwd-created",
  "scratch",
  "git-remote",
]);
export type ProjectMatchSource = typeof ProjectMatchSource.Type;

export const ProjectUnresolvedReason = Schema.Literals([
  "not-found",
  "no-git-remote",
  "invalid-cwd",
]);
export type ProjectUnresolvedReason = typeof ProjectUnresolvedReason.Type;

export const ResolveProjectResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("resolved"),
    matchedBy: ProjectMatchSource,
    project: ProjectCandidate,
    alternatives: Schema.Array(ProjectCandidate),
  }),
  Schema.Struct({
    kind: Schema.Literal("unresolved"),
    reason: ProjectUnresolvedReason,
    message: Schema.String,
    projects: Schema.Array(ProjectCandidate),
    omittedCount: Schema.Number,
  }),
]);
export type ResolveProjectResult = typeof ResolveProjectResult.Type;
