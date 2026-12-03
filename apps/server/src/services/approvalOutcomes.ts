import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import { type ApprovalRow, rowToApproval } from "./turnQueries.ts";

export type ApprovalOutcome = "allowed" | "denied" | "unknown";

export interface ResolvedApprovalView {
  readonly title: string;
  readonly command?: string | undefined;
  readonly outcome: ApprovalOutcome;
  readonly choice: string;
  readonly resolvedAt?: string | undefined;
}

const SUMMARY_LIMIT = 5;

const ALLOWING_OPTION = /^(allow|accept|approve)/i;
const DENYING_OPTION = /^(deny|decline|reject)/i;

export const classifyApprovalChoice = (optionId: string): ApprovalOutcome => {
  if (ALLOWING_OPTION.test(optionId)) return "allowed";
  if (DENYING_OPTION.test(optionId)) return "denied";

  return "unknown";
};

export const listResolvedPermissionApprovals = (
  db: Database,
  threadId: string,
): ReadonlyArray<ResolvedApprovalView> =>
  db
    .query<ApprovalRow & { readonly resolved_at: string | null }, [string]>(
      `SELECT * FROM approvals
       WHERE thread_id = ? AND kind = 'permission' AND status = 'resolved'
         AND dismissed = 0 AND selected_option_id IS NOT NULL AND selected_option_id != '__dismissed__'
       ORDER BY created_at ASC`,
    )
    .all(threadId)
    .flatMap((row) => {
      const approval = rowToApproval(row);
      const optionId = approval.selectedOptionId;
      if (optionId === undefined) return [];

      const label = approval.options.find((option) => option.id === optionId)?.label;

      return [
        {
          title: approval.title,
          ...omitUndefined({ command: approval.command }),
          outcome: classifyApprovalChoice(optionId),
          choice: label ?? optionId,
          ...omitUndefined({ resolvedAt: row.resolved_at ?? undefined }),
        },
      ];
    });

const describeApproval = (approval: ResolvedApprovalView): string => {
  const verdict = approval.outcome === "unknown" ? `chose "${approval.choice}"` : approval.outcome;
  const target = approval.command ? `${approval.title}: ${approval.command}` : approval.title;
  const when = approval.resolvedAt ? ` at ${approval.resolvedAt}` : "";

  return `${verdict} (${target})${when}`;
};

export const formatResolvedApprovals = (
  approvals: ReadonlyArray<ResolvedApprovalView>,
): string | undefined => {
  if (approvals.length === 0) return undefined;

  const shown = approvals.slice(-SUMMARY_LIMIT).map(describeApproval);
  const earlier = approvals.length - shown.length;
  const prefix = earlier > 0 ? `${earlier} earlier, then ` : "";

  return `  The user answered this worker's permission prompts: ${prefix}${shown.join("; ")}.`;
};
