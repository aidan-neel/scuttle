import type { Database } from "bun:sqlite";
import { CaptainFacet, CaptainCrewSummary } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { needsRows, totalNeeds } from "./ThreadAskService.ts";
export const hasCaptain = (db: Database, threadId: string) =>
  db.query("SELECT 1 FROM thread_captains WHERE thread_id=?").get(threadId) !== null;

export const select = `SELECT thread_id AS threadId,name,avatar_json AS avatar,description,alias,visibility,
 drive_path AS drivePath,limits_json AS limits,default_model_stack_json AS defaultModelStack,
 check_in_interval_minutes AS checkInIntervalMinutes,pinned,legacy_agent_id AS legacyAgentId,status FROM thread_captains`;
export type Row = {
  threadId: string;
  avatar: string;
  limits: string;
  defaultModelStack: string;
  pinned: number;
};
export const facet = (row: Row) =>
  Schema.decodeUnknownSync(CaptainFacet)({
    ...row,
    avatar: JSON.parse(row.avatar),
    limits: JSON.parse(row.limits),
    defaultModelStack: JSON.parse(row.defaultModelStack),
    pinned: !!row.pinned,
  });
const summarize = (db: Database, rows: Row[]) => {
  if (!rows.length) return [];
  const needs = needsRows(db);
  const stats = db
    .query<
      { id: string; crewCount: number; workingCrewCount: number; digestPreview: string | null },
      []
    >(`
 SELECT c.thread_id AS id,count(t.id) AS crewCount,
 count(*) FILTER(WHERE json_extract(t.status_json,'$.kind')='running') AS workingCrewCount,
 (SELECT summary FROM captain_quiet_runs WHERE thread_id=c.thread_id ORDER BY created_at DESC,rowid DESC LIMIT 1) AS digestPreview
 FROM thread_captains c LEFT JOIN threads t ON t.captain_thread_id=c.thread_id GROUP BY c.thread_id`)
    .all();
  const summaries = new Map(
    stats.map((s) => [s.id, { ...s, ownNeedsYouCount: 0, crewNeedsYouCount: 0, openPrCount: 0 }]),
  );
  for (const row of needs) {
    const s = row.captain && summaries.get(row.captain);
    if (!s) continue;
    s.openPrCount += row.openPrs;
    if (row.threadId === row.captain) s.ownNeedsYouCount += totalNeeds(row);
    else s.crewNeedsYouCount += totalNeeds(row);
  }
  return rows.map((row) => ({
    threadId: ThreadId.make(row.threadId),
    captain: facet(row),
    captainSummary: Schema.decodeUnknownSync(CaptainCrewSummary)(summaries.get(row.threadId)),
  }));
};

export const readCaptains = (db: Database, id?: string) =>
  summarize(
    db,
    id
      ? db.query<Row, [string]>(select + " WHERE thread_id=?").all(id)
      : db.query<Row, []>(select + " ORDER BY pinned DESC,updated_at DESC,rowid DESC").all(),
  );
