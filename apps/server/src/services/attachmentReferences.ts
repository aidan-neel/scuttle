import type { Database } from "bun:sqlite";

const REFERENCING_TABLES = ["turns", "queued_turns", "agent_issues"] as const;

export const listProjectIssueAttachmentIds = (
  db: Database,
  projectId: string,
): ReadonlyArray<string> =>
  db
    .query<{ readonly id: string }, [string]>(
      `SELECT json_extract(entry.value, '$.id') AS id
       FROM agent_issues i
       JOIN agents a ON a.id = i.agent_id, json_each(i.attachments_json) entry
       WHERE a.project_id = ? AND i.attachments_json IS NOT NULL`,
    )
    .all(projectId)
    .map((row) => row.id);

export const isAttachmentReferenced = (db: Database, id: string): boolean =>
  REFERENCING_TABLES.some(
    (table) =>
      db
        .query<{ readonly present: number }, [string]>(
          `SELECT 1 AS present FROM ${table}
           WHERE attachments_json IS NOT NULL AND instr(attachments_json, ?) > 0 LIMIT 1`,
        )
        .get(id) !== null,
  );
