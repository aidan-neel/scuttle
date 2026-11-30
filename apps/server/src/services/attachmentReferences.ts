import type { Database } from "bun:sqlite";

// Columns that can keep an attachment in use: lists of stored ids, and written text that links or paths to the file.
const REFERENCE_COLUMNS = [
  [
    "turns",
    [
      "attachments_json",
      "assistant_attachments_json",
      "user_message",
      "assistant_message",
      "final_report",
    ],
  ],
  ["queued_turns", ["attachments_json", "prompt"]],
  ["agent_issues", ["attachments_json", "description"]],
  ["agent_issue_activities", ["body"]],
  ["agent_delegations", ["brief", "result_summary"]],
  ["agent_delegation_questions", ["question", "context", "answer"]],
  ["design_artboards", ["html", "css", "background"]],
  ["design_tokens", ["value"]],
  ["design_comments", ["body"]],
  ["agent_memories", ["content"]],
  ["agents", ["instructions_md"]],
  ["scheduled_tasks", ["prompt"]],
] as const;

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
  REFERENCE_COLUMNS.some(
    ([table, columns]) =>
      db
        .query<{ readonly present: number }, [string]>(
          `SELECT 1 AS present FROM ${table}
           WHERE ${columns.map((column) => `${column} LIKE '%' || ?1 || '%'`).join(" OR ")} LIMIT 1`,
        )
        .get(id) !== null,
  );
