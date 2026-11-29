import { AskDelegationParentInput } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { McpToolDefinition } from "./mcpToolDefs.ts";
import type { TaskStatusMcpResult } from "./ScuttleMcpServer.ts";

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

export const DEFAULT_WAIT_SECONDS = 120;
export const MAX_WAIT_SECONDS = 600;

const WaitArgs = Schema.Struct({
  delegationIds: Schema.Array(NonEmpty).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
  timeoutSeconds: Schema.optionalKey(
    Schema.Number.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_WAIT_SECONDS),
    ),
  ),
});
const MessageArgs = Schema.Struct({ delegationId: NonEmpty, message: NonEmpty });
const AnswerArgs = Schema.Struct({ delegationId: NonEmpty, answer: NonEmpty });

export const DELEGATION_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_task_wait",
    title: "Wait For Delegated Tasks",
    description:
      "Block until every listed delegation settles (completed, failed, canceled) or the timeout passes, then return each task's scuttle_task_status (including `issue.state` for a linked issue). Returns early as soon as any worker asks you a question (status waiting_parent, with `question`: {kind, question, attempted?, context?, askedAt}, where kind is missing_context, test_failure, unexpected_error, plan_conflict, or other): answer it with scuttle_task_answer, then wait again. Use this instead of sleep or polling loops. `timedOut: true` means at least one task is still running; call again to keep waiting.",
    inputSchema: {
      type: "object",
      properties: {
        delegationIds: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 10,
          description: "Delegation IDs returned by scuttle_delegate_task.",
        },
        timeoutSeconds: {
          type: "number",
          minimum: 1,
          maximum: MAX_WAIT_SECONDS,
          default: DEFAULT_WAIT_SECONDS,
        },
      },
      required: ["delegationIds"],
    },
  },
  {
    name: "scuttle_task_answer",
    title: "Answer A Worker's Question",
    description:
      "Answer the pending question of a worker you delegated (status waiting_parent). The answer goes straight to the blocked worker, which resumes. The returned status is a snapshot taken as the answer is delivered, so it usually still says running and carries `currentActivity`, which disappears once the worker settles; call scuttle_task_wait for the result. To stop the worker instead, call scuttle_task_cancel.",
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
      "Send review feedback or more work to a settled worker. The delegation reopens as running, the worker continues in the same thread and worktree, and its next result replaces the summary. Returns the task's scuttle_task_status; a linked issue keeps its state. Rejected while the worker is still running; call scuttle_task_wait first.",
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
];

export const DELEGATION_MCP_TOOL_NAMES = DELEGATION_MCP_TOOLS.map((tool) => tool.name);

const isActive = (status: string) => status === "running";

export interface DelegationToolDeps {
  readonly status: (delegationId: string) => Promise<TaskStatusMcpResult>;
  readonly message: (delegationId: string, message: string) => Promise<unknown>;
  readonly answer: (delegationId: string, answer: string) => Promise<unknown>;
  readonly ask: (input: AskDelegationParentInput) => Promise<unknown>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly pollMs?: number;
}

export const dispatchDelegationMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  deps: DelegationToolDeps,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_task_wait": {
      const input = Schema.decodeUnknownSync(WaitArgs)(args);
      const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
      const now = deps.now ?? Date.now;
      const deadline = now() + (input.timeoutSeconds ?? DEFAULT_WAIT_SECONDS) * 1_000;
      for (;;) {
        const tasks = await Promise.all(input.delegationIds.map((id) => deps.status(id)));
        const running = tasks.some((t) => isActive(t.status));
        const asking = tasks.some((t) => t.status === "waiting_parent");
        if (asking || !running || now() >= deadline) {
          return { timedOut: running && !asking, tasks };
        }
        await sleep(Math.min(deps.pollMs ?? 1_000, Math.max(0, deadline - now())));
      }
    }
    case "scuttle_task_answer": {
      const input = Schema.decodeUnknownSync(AnswerArgs)(args);
      await deps.answer(input.delegationId, input.answer);
      return await deps.status(input.delegationId);
    }
    case "scuttle_ask_parent":
      return await deps.ask(Schema.decodeUnknownSync(AskDelegationParentInput)(args));
    case "scuttle_task_message": {
      const input = Schema.decodeUnknownSync(MessageArgs)(args);
      await deps.message(input.delegationId, input.message);
      return await deps.status(input.delegationId);
    }
    default:
      throw new Error(`Unknown delegation MCP tool: ${name}`);
  }
};
