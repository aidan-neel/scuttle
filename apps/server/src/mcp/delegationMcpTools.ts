import { AskDelegationParentInput } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { AntigravityGuard } from "./antigravityGuard.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";
import type { TaskStatusMcpResult } from "./ScuttleMcpServer.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const MessageArgs = Schema.Struct({ delegationId: NonEmpty, message: NonEmpty });
const AnswerArgs = Schema.Struct({ delegationId: NonEmpty, answer: NonEmpty });

export const DELEGATION_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_task_answer",
    title: "Answer A Worker's Question",
    description:
      "Answer the pending question of a worker you delegated (status waiting_parent). The answer goes straight to the blocked worker, which resumes. The returned status is a snapshot taken as the answer is delivered, so it usually still says running and carries `currentActivity`, which disappears once the worker settles; Scuttle wakes you with the result. To stop the worker instead, call scuttle_task_cancel.",
    inputSchema: {
      type: "object",
      properties: {
        delegationId: { type: "string", minLength: 1 },
        answer: {
          type: "string",
          minLength: 1,
          description: "The concrete decision or fix guidance the worker needs.",
        },
      },
      required: ["delegationId", "answer"],
    },
  },
  {
    name: "scuttle_ask_parent",
    title: "Ask Your Parent Agent",
    description:
      'For delegated workers only: ask the thread that delegated you and block until it answers. Follow `answer` only when `status` is "answered"; otherwise stop and report the blocker.',
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", minLength: 1 },
        kind: {
          type: "string",
          enum: ["missing_context", "test_failure", "unexpected_error", "plan_conflict", "other"],
        },
        attempted: { type: "string", description: "What you already tried." },
        context: { type: "string", description: "Errors or excerpts the parent needs." },
      },
      required: ["question"],
    },
  },
  {
    name: "scuttle_task_message",
    title: "Send Follow-Up To Delegated Task",
    description:
      "Resume a settled worker that holds expensive uncommitted worktree state or a live process; for other fixes and reviews delegate a fresh worker. The delegation reopens as running, the worker continues in the same thread and worktree, and its next result replaces the summary. Returns the task's scuttle_task_status; a linked issue keeps its state. Then end your turn: Scuttle wakes you when the worker settles again. Rejected while the worker is still running.",
    inputSchema: {
      type: "object",
      properties: {
        delegationId: { type: "string", minLength: 1 },
        message: {
          type: "string",
          minLength: 1,
          description: "Self-contained follow-up: what to change and how to verify it.",
        },
      },
      required: ["delegationId", "message"],
    },
  },
  {
    name: "scuttle_task_steer",
    title: "Steer A Running Worker",
    description:
      "Redirect a worker you delegated while it runs, without waiting for it to settle: a changed requirement, a wrong path to stop, a finding it needs now. Claude workers get the message inside their current turn (`delivery: injected`); other providers stop the current turn and start a new one with it (`delivery: restarted`). Returns `delivery` and the task's scuttle_task_status. Then end your turn: Scuttle wakes you when the worker settles. Rejected for a worker that is not running (use scuttle_task_message), blocked on a question (use scuttle_task_answer), or out of budget.",
    inputSchema: {
      type: "object",
      properties: {
        delegationId: { type: "string", minLength: 1 },
        message: {
          type: "string",
          minLength: 1,
          description: "Self-contained direction: what to change now, and why.",
        },
      },
      required: ["delegationId", "message"],
    },
  },
];

export const DELEGATION_MCP_TOOL_NAMES = DELEGATION_MCP_TOOLS.map((tool) => tool.name);

export interface DelegationToolDeps {
  readonly guard: Pick<AntigravityGuard, "assertDelegation">;
  readonly status: (delegationId: string) => Promise<TaskStatusMcpResult>;
  readonly message: (delegationId: string, message: string) => Promise<unknown>;
  readonly steer: (
    delegationId: string,
    message: string,
  ) => Promise<{ readonly delivery: "injected" | "restarted" }>;
  readonly answer: (delegationId: string, answer: string) => Promise<unknown>;
  readonly ask: (input: AskDelegationParentInput) => Promise<unknown>;
}

export const dispatchDelegationMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  deps: DelegationToolDeps,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_task_answer": {
      const input = Schema.decodeUnknownSync(AnswerArgs)(args);
      deps.guard.assertDelegation(input.delegationId, "answering a worker's question");
      await deps.answer(input.delegationId, input.answer);
      return await deps.status(input.delegationId);
    }
    case "scuttle_ask_parent":
      return await deps.ask(Schema.decodeUnknownSync(AskDelegationParentInput)(args));
    case "scuttle_task_message": {
      const input = Schema.decodeUnknownSync(MessageArgs)(args);
      deps.guard.assertDelegation(input.delegationId, "messaging a worker");
      await deps.message(input.delegationId, input.message);
      return await deps.status(input.delegationId);
    }
    case "scuttle_task_steer": {
      const input = Schema.decodeUnknownSync(MessageArgs)(args);
      deps.guard.assertDelegation(input.delegationId, "steering a worker");
      const { delivery } = await deps.steer(input.delegationId, input.message);
      return { delivery, ...(await deps.status(input.delegationId)) };
    }
    default:
      throw new Error(`Unknown delegation MCP tool: ${name}`);
  }
};
