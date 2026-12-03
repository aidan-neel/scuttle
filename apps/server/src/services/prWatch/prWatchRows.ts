import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type { ForgeKind, PrWatch } from "@scuttle/contracts";
import {
  ForgeKind as ForgeKindSchema,
  PrSnapshot as PrSnapshotSchema,
  PrWatchStatus as PrWatchStatusSchema,
  PrWatchUntil as PrWatchUntilSchema,
} from "@scuttle/contracts";
import { ProjectId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export interface PrWatchRow {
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

export const PR_WATCH_COLS =
  "id, thread_id, project_id, forge, repo, pr_number, url, title, until_mode, status, last_head_sha, last_snapshot_json, last_wake_reason, last_error, last_checked_at, created_at, updated_at";

const decodeOpt = <A>(schema: Schema.Decoder<A>, raw: unknown, fallback: A): A => {
  const res = Schema.decodeUnknownOption(schema)(raw);
  return res._tag === "Some" ? res.value : fallback;
};

export const rowToWatch = (row: PrWatchRow): PrWatch => {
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
    ...omitUndefined({
      lastWakeReason: row.last_wake_reason ?? undefined,
      lastError: row.last_error ?? undefined,
      lastCheckedAt: row.last_checked_at ?? undefined,
    }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export const readWatch = (db: Database, id: PrWatchId): PrWatch | null => {
  const row = db
    .query<PrWatchRow, [string]>(`SELECT ${PR_WATCH_COLS} FROM pr_watches WHERE id = ?`)
    .get(id);
  return row ? rowToWatch(row) : null;
};

export const defaultPrUrl = (forge: ForgeKind, repo: string, num: number): string =>
  forge === "gitlab"
    ? `https://gitlab.com/${repo}/-/merge_requests/${num}`
    : `https://github.com/${repo}/pull/${num}`;
