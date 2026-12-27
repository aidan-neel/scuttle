import { AFTER_DISPATCH } from "../services/agent/agentAutonomy.ts";
import type { WorkerDelivery } from "../services/agent/workerDelivery.ts";
import { environmentId } from "./toolSchema.ts";
import { AskDelegationParentInput } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { AntigravityGuard } from "./antigravityGuard.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";
import type { TaskStatusMcpResult } from "./delegationMcpTypes.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const MessageArgs = Schema.Struct({ delegationId: NonEmpty, message: NonEmpty });
const AnswerArgs = Schema.Struct({ delegationId: NonEmpty, answer: NonEmpty });
const ApproveArgs = Schema.Struct({
  delegationId: NonEmpty,
  approvalId: NonEmpty,
  decision: Schema.Literals(["allow", "deny"]),
  reason: Schema.optionalKey(Schema.String),
});

const decodeMessageArgs = Schema.decodeUnknownSync(MessageArgs);
const decodeAnswerArgs = Schema.decodeUnknownSync(AnswerArgs);
const decodeApproveArgs = Schema.decodeUnknownSync(ApproveArgs);
const decodeAskParentArgs = Schema.decodeUnknownSync(AskDelegationParentInput);

export const DELEGATION_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_task_answer",
    title: "Answer A Worker's Question",
    description:
      "Answer the pending question of a worker you delegated (status waiting_parent). The answer goes straight to the blocked worker, which resumes. The returned status is a snapshot taken as the answer is delivered, so it usually still says running and carries `currentActivity`, which disappears once the worker settles; Scuttle wakes you with the result. To stop the worker instead, call scuttle_task_cancel.",
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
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
    name: "scuttle_task_approve",
    title: "Approve or Deny a Worker's Permission Prompt",
    description:
      'Resolve a pending permission prompt on a worker you delegated (listed in scuttle_task_status `pendingApprovals` with its `approvalId`). decision "allow" or "deny"; deny reason is shown to the worker. Questions to the user are not permissions: answer those with scuttle_task_answer. Returns the task status snapshot; the worker resumes as soon as the prompt resolves.',
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
        delegationId: { type: "string", minLength: 1 },
        approvalId: { type: "string", minLength: 1 },
        decision: { type: "string", enum: ["allow", "deny"] },
        reason: { type: "string", description: "Why you denied it, passed to the worker." },
      },
      required: ["delegationId", "approvalId", "decision"],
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
      "Send a worker you delegated a message. A running worker gets it as its next turn, so it is never interrupted (`delivery: queued`): use this to add a small piece of scope, and scuttle_task_steer when the worker must change course now. Messages keep their order, survive a server restart, and are dropped if you cancel the worker. The worker settles, and you are woken, only after its last queued message. A settled or canceled worker reopens in the same thread and worktree (`delivery: started`), and its next result replaces the summary: do that only when it holds expensive uncommitted worktree state or a live process, and delegate a fresh worker for other fixes and reviews. Returns the task's scuttle_task_status with `delivery`; `queuedMessages` counts messages the worker has not started. If a turn fails, the worker settles as failed and keeps them until you message it again. A linked issue keeps its state. " +
      AFTER_DISPATCH +
      " Rejected for a worker that is itself waiting to start, or blocked on a question (use scuttle_task_answer).",
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
        delegationId: { type: "string", minLength: 1 },
        message: {
          type: "string",
          minLength: 1,
          description: "Self-contained message: what to add or change and how to verify it.",
        },
      },
      required: ["delegationId", "message"],
    },
  },
  {
    name: "scuttle_task_steer",
    title: "Steer A Running Worker",
    description:
      "Redirect a worker you delegated while it runs, without waiting for it to settle: a changed requirement, a wrong path to stop, a finding it needs now. Scuttle stops the worker's current turn and starts a new one in the same session with your message, shown in the worker's thread as a message from you. Returns the task's scuttle_task_status with `delivery` set to `new_turn`, taken after the stopped turn settles so its spend is counted. " +
      AFTER_DISPATCH +
      " To add scope without stopping its current work, use scuttle_task_message. Rejected for a worker that is not running (use scuttle_task_message), or blocked on a question (use scuttle_task_answer).",
    inputSchema: {
      type: "object",
      properties: {
        environmentId,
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

interface DelegationToolDeps {
  readonly guard: Pick<AntigravityGuard, "assertDelegation">;
  readonly status: (delegationId: string) => Promise<TaskStatusMcpResult>;
  readonly message: (
    delegationId: string,
    message: string,
  ) => Promise<Pick<WorkerDelivery, "delivery">>;
  readonly steer: (delegationId: string, message: string) => Promise<unknown>;
  readonly answer: (delegationId: string, answer: string) => Promise<unknown>;
  readonly approve: (
    delegationId: string,
    approvalId: string,
    decision: "allow" | "deny",
    reason?: string,
  ) => Promise<unknown>;
  readonly ask: (input: AskDelegationParentInput) => Promise<unknown>;
}

export const dispatchDelegationMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  deps: DelegationToolDeps,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_task_answer": {
      const input = decodeAnswerArgs(args);
      deps.guard.assertDelegation(input.delegationId, "answering a worker's question");
      await deps.answer(input.delegationId, input.answer);
      return await deps.status(input.delegationId);
    }
    case "scuttle_task_approve": {
      const input = decodeApproveArgs(args);
      deps.guard.assertDelegation(input.delegationId, "approving a worker's permission");
      await deps.approve(input.delegationId, input.approvalId, input.decision, input.reason);
      return await deps.status(input.delegationId);
    }
    case "scuttle_ask_parent":
      return await deps.ask(decodeAskParentArgs(args));
    case "scuttle_task_message": {
      const input = decodeMessageArgs(args);
      deps.guard.assertDelegation(input.delegationId, "messaging a worker");
      const { delivery } = await deps.message(input.delegationId, input.message);
      return { ...(await deps.status(input.delegationId)), delivery };
    }
    case "scuttle_task_steer": {
      const input = decodeMessageArgs(args);
      deps.guard.assertDelegation(input.delegationId, "steering a worker");
      await deps.steer(input.delegationId, input.message);
      return { ...(await deps.status(input.delegationId)), delivery: "new_turn" };
    }
    default:
      throw new Error(`Unknown delegation MCP tool: ${name}`);
  }
};
