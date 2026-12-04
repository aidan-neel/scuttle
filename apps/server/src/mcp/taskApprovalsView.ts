import type { Database } from "bun:sqlite";

export interface TaskApprovalView {
  readonly title: string;
  readonly command?: string | undefined;
  readonly requestedAt: string;
}

export const listTaskApprovals = (
  db: Database,
  childThreadId: string,
): ReadonlyArray<TaskApprovalView> =>
  db
    .query<
      { readonly title: string; readonly command: string | null; readonly created_at: string },
      [string]
    >(
      "SELECT title, command, created_at FROM approvals WHERE thread_id = ? AND status = 'pending' ORDER BY created_at ASC",
    )
    .all(childThreadId)
    .map((row) => ({
      title: row.title,
      ...(row.command !== null ? { command: row.command } : {}),
      requestedAt: row.created_at,
    }));
