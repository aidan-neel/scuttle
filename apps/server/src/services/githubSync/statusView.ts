import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type { GithubSyncStatus, ProjectGithubSync } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { listIssues } from "../agent/agentWorkStore.ts";
import { countLinks } from "./linkStore.ts";
import type { SyncRecord } from "./syncStore.ts";

const ERROR_CODES = new Set([
  "rate-limited",
  "not-found",
  "forbidden",
  "issues-disabled",
  "network",
  "server",
  "invalid-response",
]);

const NOT_GITHUB_REASONS = ["not-a-repo", "no-remote", "other-forge"] as const;

type ErrorCode = Extract<GithubSyncStatus, { kind: "error" }>["code"];

const asErrorCode = (raw: string | null): ErrorCode =>
  raw !== null && ERROR_CODES.has(raw) ? (raw as ErrorCode) : "server";

const asNotGithubReason = (raw: string | null) =>
  NOT_GITHUB_REASONS.find((reason) => reason === raw) ?? "no-remote";

export const buildStatus = (db: Database, rec: SyncRecord): GithubSyncStatus => {
  if (rec.statusKind === "not-github") {
    return { kind: "not-github", reason: asNotGithubReason(rec.statusCode) };
  }
  if (rec.repo === null) return rec.enabled ? { kind: "checking" } : { kind: "off" };
  if (!rec.enabled) return { kind: "off", repo: rec.repo };
  switch (rec.statusKind) {
    case "pending":
    case "off":
      return { kind: "checking" };
    case "no-agent":
      return { kind: "no-agent", repo: rec.repo };
    case "waiting-login":
      return { kind: "waiting-login", repo: rec.repo, detail: rec.statusDetail ?? "" };
    case "importing":
      return {
        kind: "importing",
        repo: rec.repo,
        imported: rec.fullImported,
        ...(rec.openEstimate !== null ? { estimatedTotal: rec.openEstimate } : {}),
      };
    case "error":
      return {
        kind: "error",
        repo: rec.repo,
        code: asErrorCode(rec.statusCode),
        detail: rec.statusDetail ?? "GitHub sync failed.",
        ...omitUndefined({
          retryAt: rec.nextAttemptAt ?? undefined,
          lastSyncedAt: rec.lastSyncedAt ?? undefined,
        }),
      };
    case "synced": {
      const counts = countLinks(db, rec.projectId, rec.repo);
      const diverged =
        rec.agentId === null
          ? 0
          : listIssues(db, rec.agentId).filter((issue) => issue.github?.remote !== undefined)
              .length;
      return {
        kind: "synced",
        repo: rec.repo,
        lastSyncedAt: rec.lastSyncedAt ?? "",
        ...(rec.nextAttemptAt !== null ? { nextCheckAt: rec.nextAttemptAt } : {}),
        openCount: counts.open,
        goneCount: counts.gone,
        divergedCount: diverged,
      };
    }
  }
};

export const toProjectSync = (db: Database, rec: SyncRecord): ProjectGithubSync => ({
  projectId: ProjectId.make(rec.projectId),
  enabled: rec.enabled,
  status: buildStatus(db, rec),
});
