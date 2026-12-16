import type { Database } from "bun:sqlite";

export interface TaskApprovalView {
  readonly approvalId: string;
  readonly kind: "permission";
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
      {
        readonly id: string;
        readonly title: string;
        readonly command: string | null;
        readonly created_at: string;
      },
      [string]
    >(
      "SELECT id, title, command, created_at FROM approvals WHERE thread_id = ? AND kind = 'permission' AND status = 'pending' ORDER BY created_at ASC",
    )
    .all(childThreadId)
    .map((row) => ({
      approvalId: row.id,
      kind: "permission" as const,
      title: row.title,
      ...(row.command !== null ? { command: row.command } : {}),
      requestedAt: row.created_at,
    }));
