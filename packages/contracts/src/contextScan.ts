import * as Schema from "effect/Schema";

export const RepoRuleKind = Schema.Literals([
  "agents_md",
  "claude_md",
  "gemini_md",
  "cursor_rule",
  "capy_rule",
  "scuttle_rule",
  "claude_rule",
]);
export type RepoRuleKind = typeof RepoRuleKind.Type;

export const RepoContextFile = Schema.Struct({
  relPath: Schema.String,
  kind: RepoRuleKind,
  scopeDir: Schema.String,
  sha256: Schema.String,
  lastModifiedIso: Schema.String,
  lastCommitSha: Schema.optionalKey(Schema.String),
  ageDays: Schema.Number,
  stale: Schema.Boolean,
  alwaysApply: Schema.optionalKey(Schema.Boolean),
  globs: Schema.optionalKey(Schema.Array(Schema.String)),
  description: Schema.optionalKey(Schema.String),
  tokenEstimate: Schema.Number,
});
export type RepoContextFile = typeof RepoContextFile.Type;

export const RepoSkillEntry = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  relPath: Schema.String,
  absPath: Schema.String,
  source: Schema.Literals(["repo"]),
  sha256: Schema.String,
  lastModifiedIso: Schema.String,
  lastCommitSha: Schema.optionalKey(Schema.String),
  ageDays: Schema.Number,
  stale: Schema.Boolean,
});
export type RepoSkillEntry = typeof RepoSkillEntry.Type;

export const RepoContextScanResult = Schema.Struct({
  cwd: Schema.String,
  headSha: Schema.optionalKey(Schema.String),
  scannedAt: Schema.String,
  fingerprint: Schema.String,
  rules: Schema.Array(RepoContextFile),
  skills: Schema.Array(RepoSkillEntry),
  totalRuleTokens: Schema.Number,
  totalSkillIndexTokens: Schema.Number,
});
export type RepoContextScanResult = typeof RepoContextScanResult.Type;

export const REPO_CONTEXT_STALE_DAYS = 90;
