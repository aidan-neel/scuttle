import type { Database } from "bun:sqlite";
import type { AgentIssue } from "@scuttle/contracts";
import { promptIssueDescription, promptIssueTitle } from "./agentIssuePromptText.ts";
import { describeIssueAttachments } from "./agentIssueAttachments.ts";
import { ISSUE_STATE_LABELS } from "./agentIssueTransitions.ts";

export const buildIssueUpdatePrompt = (
  db: Database,
  input: {
    readonly issue: AgentIssue;
    readonly summary: string;
    readonly detail?: string;
    readonly comment?: string;
  },
): string => {
  const { issue, summary, detail, comment } = input;
  return [
    `Issue update on **${issue.key}: ${promptIssueTitle(issue, 200)}** (${issue.id}).`,
    `Status: ${ISSUE_STATE_LABELS[issue.state]} · Priority: ${issue.priority}.`,
    summary,
    ...(detail && detail.trim().length > 0
      ? [
          "",
          ...(issue.github === undefined
            ? [detail.trim()]
            : promptIssueDescription({ ...issue, description: detail })),
        ]
      : []),
    ...(comment && comment.trim().length > 0 ? ["", comment.trim()] : []),
    ...describeIssueAttachments(db, issue),
    "",
    `Update via REST with \`-H "$SCUTTLE_API_AUTH"\` and \`"actor":"agent"\`: PATCH \`$SCUTTLE_API_URL/api/agents/${issue.agentId}/issues/${issue.id}\` or comment via POST \`$SCUTTLE_API_URL/api/agents/${issue.agentId}/issues/${issue.id}/comments\`. Set \`"state":"needs_you"\` (and optionally \`"assignee":{"kind":"user"}\`) if you need user input.`,
  ].join("\n");
};
