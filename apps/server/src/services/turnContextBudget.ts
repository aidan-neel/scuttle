import type { Database } from "bun:sqlite";
import { charsToTokens, type Thread, type ThreadAttachment } from "@scuttle/contracts";
import { listedMcpTools } from "../mcp/mcpToolDefs.ts";
import {
  IMAGE_ATTACHMENT_TOKENS,
  measureMcpTokens,
  type PreTurnBudget,
  type SectionTokens,
} from "./contextBudgetTelemetry.ts";
import { readPerformanceTrackingEnabled } from "./ModelPerformanceService.ts";
import { formatPromptWithAttachments } from "./threadStore.ts";

interface EpochChars {
  readonly conversation: number;
  readonly activities: number;
  readonly approvals: number;
}

const readEpochChars = (
  db: Database,
  threadId: string,
  epoch: number,
  excludedTurnId: string,
): EpochChars => {
  const scope = [threadId, epoch, excludedTurnId] as const;
  const sum = (sql: string): number =>
    db.query<{ readonly chars: number }, [string, number, string]>(sql).get(...scope)?.chars ?? 0;

  return {
    conversation: sum(
      `SELECT COALESCE(SUM(LENGTH(user_message) + LENGTH(assistant_message) + LENGTH(thinking_text)), 0) AS chars
       FROM turns WHERE thread_id = ? AND session_epoch = ? AND id != ?`,
    ),
    activities: sum(
      `SELECT COALESCE(SUM(LENGTH(a.label) + COALESCE(LENGTH(a.detail), 0)), 0) AS chars
       FROM activities a JOIN turns t ON t.id = a.turn_id
       WHERE t.thread_id = ? AND t.session_epoch = ? AND t.id != ?`,
    ),
    approvals: sum(
      `SELECT COALESCE(SUM(LENGTH(p.title) + COALESCE(LENGTH(p.description), 0) + COALESCE(LENGTH(p.command), 0)), 0) AS chars
       FROM approvals p JOIN turns t ON t.id = p.turn_id
       WHERE t.thread_id = ? AND t.session_epoch = ? AND t.id != ?`,
    ),
  };
};

/**
 * Measures what a turn adds to its session's context before the provider reports any usage:
 * the sections the turn assembled, the MCP tool schemas, the epoch's earlier turns, and the
 * user's message.
 */
export const measurePreTurnBudget = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly turnId: string;
  readonly sections: SectionTokens;
  readonly prompt: string;
  readonly textAttachments: ReadonlyArray<ThreadAttachment>;
  readonly imageAttachmentCount: number;
  readonly mcpSession: {
    readonly agentId?: string | undefined;
    readonly delegationId?: string | undefined;
  } | null;
  readonly externalServerCount: number;
}): PreTurnBudget => {
  const { db, thread } = input;
  const prior = readEpochChars(db, thread.id, thread.sessionEpoch ?? 0, input.turnId);
  const mcp =
    input.mcpSession === null
      ? 0
      : measureMcpTokens({
          catalog: listedMcpTools(readPerformanceTrackingEnabled(db)),
          session: input.mcpSession,
          externalServerCount: input.externalServerCount,
        });

  return {
    ...input.sections,
    mcp,
    priorConversationTokens: charsToTokens(prior.conversation),
    priorToolTokens: charsToTokens(prior.activities + prior.approvals),
    userMessageTokens:
      charsToTokens(formatPromptWithAttachments(input.prompt, input.textAttachments).length) +
      input.imageAttachmentCount * IMAGE_ATTACHMENT_TOKENS,
  };
};
