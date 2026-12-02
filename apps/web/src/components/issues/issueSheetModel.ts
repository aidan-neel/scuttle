import type { AgentIssue } from "@scuttle/contracts";

export type IssueSelection =
  | { readonly kind: "none" }
  | { readonly kind: "loading" }
  | { readonly kind: "found"; readonly issue: AgentIssue }
  | { readonly kind: "missing"; readonly param: string };

export const resolveIssueSelection = (
  issues: ReadonlyArray<AgentIssue>,
  param: string | undefined,
  loading: boolean,
): IssueSelection => {
  if (param === undefined) return { kind: "none" };
  const byId = issues.find((issue) => issue.id === param);
  if (byId !== undefined) return { kind: "found", issue: byId };
  const byKey = issues.find((issue) => issue.key === param);
  if (byKey !== undefined) return { kind: "found", issue: byKey };
  return loading ? { kind: "loading" } : { kind: "missing", param };
};

export const issueSearchParam = (issue: AgentIssue, issues: ReadonlyArray<AgentIssue>): string =>
  issues.some((other) => other.key === issue.key && other.id !== issue.id) ? issue.id : issue.key;

export interface ColumnPosition {
  readonly index: number;
  readonly total: number;
  readonly previous: AgentIssue | null;
  readonly next: AgentIssue | null;
}

export const columnPosition = (
  issue: AgentIssue,
  column: ReadonlyArray<AgentIssue>,
): ColumnPosition | null => {
  const index = column.findIndex((candidate) => candidate.id === issue.id);
  if (index === -1) return null;
  return {
    index,
    total: column.length,
    previous: column[index - 1] ?? null,
    next: column[index + 1] ?? null,
  };
};

export interface RowScrollInput {
  readonly rowHeights: ReadonlyArray<number>;
  readonly gap: number;
  readonly index: number;
  readonly scrollTop: number;
  readonly viewportHeight: number;
}

export const rowScrollTarget = ({
  rowHeights,
  gap,
  index,
  scrollTop,
  viewportHeight,
}: RowScrollInput): number | null => {
  const height = rowHeights[index];
  if (height === undefined) return null;
  let top = 0;
  for (let i = 0; i < index; i += 1) top += (rowHeights[i] ?? 0) + gap;
  const bottom = top + height;
  if (top < scrollTop) return top;
  if (bottom > scrollTop + viewportHeight) return Math.max(0, bottom - viewportHeight);
  return null;
};

const ARROW_STEPS: Readonly<Record<string, "previous" | "next">> = {
  ArrowUp: "previous",
  ArrowDown: "next",
};

export const stepDirection = (event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}): "previous" | "next" | null =>
  event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
    ? null
    : (ARROW_STEPS[event.key] ?? null);

export const commentNotifyTarget = (issue: AgentIssue): AgentIssue["agentId"] | null => {
  if (issue.assignee.kind === "agent") return issue.assignee.agentId;
  return issue.state === "needs_you" || issue.createdBy === "agent" ? issue.agentId : null;
};

export interface CommentAttachment {
  readonly id?: string;
  readonly name: string;
  readonly content?: string;
  readonly mimeType?: string;
}

const escapeAlt = (name: string) => name.replace(/[[\]\\]/g, "\\$&");

export const buildCommentBody = (
  prompt: string,
  attachments: ReadonlyArray<CommentAttachment>,
): string => {
  let body = prompt;
  const images: string[] = [];
  for (const attachment of attachments) {
    if (attachment.content !== undefined) {
      const fenced = `\n\`\`\`\n${attachment.content}\n\`\`\`\n`;
      const marker = `[Snippet: ${attachment.name}]`;
      body = body.includes(marker) ? body.replace(marker, fenced) : `${body}\n${fenced}`;
    } else if (attachment.id !== undefined) {
      images.push(`![${escapeAlt(attachment.name)}](/api/attachments/${attachment.id})`);
    }
  }
  return [body.trim(), images.join("\n")].filter((part) => part.length > 0).join("\n\n");
};

interface Span {
  readonly left: number;
  readonly right: number;
}

const COLUMN_MARGIN = 8;

export const revealColumn = (column: Span, board: Span, sheet: Span | null): number => {
  const sheetDocked = sheet !== null && sheet.left > board.left + COLUMN_MARGIN;
  const visibleRight = sheetDocked ? sheet.left - COLUMN_MARGIN : board.right;
  if (column.right > visibleRight) {
    return Math.min(column.right - visibleRight, column.left - board.left);
  }
  return column.left < board.left ? column.left - board.left : 0;
};
