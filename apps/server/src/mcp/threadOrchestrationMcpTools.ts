import { EffortLevel, InteractionMode, ProviderKind, RuntimeMode } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";
import {
  InterruptArgs,
  LaunchArgs,
  PromoteArgs,
  SearchArgs,
  SendArgs,
  SubmitOutputArgs,
  WaitArgs,
} from "./threadOrchestrationArgs.ts";
import {
  interruptThread,
  launchThread,
  promoteThreadToAgent,
  searchThreads,
  sendToThread,
  submitOutput,
  type ThreadOrchestrationDeps,
  waitForThreadTurn,
} from "./threadOrchestrationHandlers.ts";

const str = { type: "string", minLength: 1 };
const clientRequestId = {
  type: "string",
  minLength: 1,
  maxLength: 200,
  description: "Idempotency key. On an error or lost reply, call again with the same key.",
};
const outputSchema = {
  type: "object",
  description:
    "JSON Schema for a result the turn must return as data with scuttle_submit_output. Read it back as `output` from scuttle_thread_wait. Never steers.",
};
const modelSelection = {
  type: "object",
  description: "Provider and model, as scuttle_capabilities lists them. Omitted: yours.",
  properties: {
    providerId: str,
    providerKind: { type: "string", enum: [...ProviderKind.literals] },
    model: str,
    effort: { type: "string", enum: [...EffortLevel.literals] },
  },
  required: ["providerId", "providerKind", "model"],
};

export const THREAD_ORCHESTRATION_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_thread_launch",
    title: "Launch Thread",
    description:
      "Create a top-level thread, then start it with `message` (omit it for an idle thread). Omit `projectId`, model, and modes to inherit yours; modes never run looser than yours. `scratch: true` starts it with no project. `workspaceStrategy`: `root` (the project checkout, the default), `worktree` (a new checkout from `baseRef`; independent work uses the default branch with `startFromOrigin: true`), or `existing_worktree` (bind `worktreePath`). Follow it with scuttle_thread_wait or scuttle_thread_read. Mention it with its `link` verbatim.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: str,
        scratch: { type: "boolean" },
        title: { type: "string", minLength: 1, maxLength: 72 },
        message: { type: "string", maxLength: 120_000 },
        modelSelection,
        runtimeMode: { type: "string", enum: [...RuntimeMode.literals] },
        interactionMode: { type: "string", enum: [...InteractionMode.literals] },
        workspaceStrategy: {
          oneOf: [
            { type: "object", properties: { kind: { const: "root" } }, required: ["kind"] },
            {
              type: "object",
              properties: {
                kind: { const: "worktree" },
                baseRef: str,
                startFromOrigin: { type: "boolean" },
              },
              required: ["kind"],
            },
            {
              type: "object",
              properties: { kind: { const: "existing_worktree" }, worktreePath: str },
              required: ["kind", "worktreePath"],
            },
          ],
        },
        outputSchema: {
          ...outputSchema,
          description: "As in scuttle_thread_send. Needs `message`.",
        },
        clientRequestId,
      },
      required: [],
    },
  },
  {
    name: "scuttle_thread_send",
    title: "Send to Thread",
    description:
      "Send a message to another thread. `mode`: `auto` (default) starts an idle thread, steers a running turn, or queues; `queue` adds a new turn; `steer` updates the running turn; `restart` interrupts the running turn and starts this one. `freshContext: true` clears the thread's provider session first, like /clear. Returns `delivery` (started, steered, queued, restarted) with the `turnId` or `queuedTurnId`.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: str,
        message: { type: "string", minLength: 1, maxLength: 120_000 },
        mode: { type: "string", enum: ["auto", "queue", "steer", "restart"], default: "auto" },
        freshContext: { type: "boolean" },
        outputSchema,
        clientRequestId,
      },
      required: ["threadId", "message"],
    },
  },
  {
    name: "scuttle_thread_wait",
    title: "Wait for Thread",
    description:
      "Wait for a thread's turn to settle and return its final text, plus `output` when the turn was sent with `outputSchema` and has submitted it. No `turnId`: the latest. Returns at once when idle, and early when the thread waits on a user approval. `timeoutMs` defaults to 30000 (max 300000); on `timedOut: true`, call again.",
    inputSchema: {
      type: "object",
      properties: {
        threadId: str,
        turnId: str,
        timeoutMs: { type: "integer", minimum: 0, maximum: 300_000, default: 30_000 },
      },
      required: ["threadId"],
    },
  },
  {
    name: "scuttle_thread_interrupt",
    title: "Interrupt Thread",
    description:
      "Interrupt another thread's running turn. No `turnId`: the newest running turn. Returns `no_active_run` when the thread is idle. For a delegated worker, prefer scuttle_task_cancel.",
    inputSchema: {
      type: "object",
      properties: { threadId: str, turnId: str },
      required: ["threadId"],
    },
  },
  {
    name: "scuttle_submit_output",
    title: "Submit Structured Output",
    description:
      "Return this turn's result as data when the message asked for it with a JSON Schema. `json`: JSON text that matches the schema. A rejection says what did not match; fix it and call again.",
    inputSchema: {
      type: "object",
      properties: { json: { type: "string", maxLength: 200_000 } },
      required: ["json"],
    },
  },
  {
    name: "scuttle_thread_promote_to_agent",
    title: "Promote Thread to Scuttlehead",
    description:
      "Turn another idle thread into a persistent Scuttlehead. The thread keeps its history, checkout, checkpoints, PRs, environment, and workers, and becomes the Scuttlehead's home thread. Scuttle seeds the Scuttlehead's purpose, instructions, memories, and scratchpad from the thread (`seedFromHistory: false` skips that). `name` and `purpose` override the seed. Fails when the thread is running, already a Scuttlehead's home, or a delegated worker. Returns the Scuttlehead's `agentId`, `link`, and `seedSource` (model, fallback, or none).",
    inputSchema: {
      type: "object",
      properties: {
        threadId: str,
        name: { type: "string", minLength: 1, maxLength: 120 },
        purpose: { type: "string", maxLength: 400 },
        seedFromHistory: { type: "boolean", default: true },
      },
      required: ["threadId"],
    },
  },
  {
    name: "scuttle_thread_search",
    title: "Search Threads",
    description:
      "Search threads by message text, then title, branch, and project name. Searches your project unless you pass `projectId` or `allProjects: true`. Each match has its `source` (user, assistant, or title), a snippet, and a `link` to use verbatim.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500 },
        projectId: str,
        allProjects: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      },
      required: ["query"],
    },
  },
];

export const THREAD_ORCHESTRATION_MCP_TOOL_NAMES = THREAD_ORCHESTRATION_MCP_TOOLS.map(
  (tool) => tool.name,
);

export const dispatchThreadOrchestrationMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  session: McpSessionContext,
  deps: ThreadOrchestrationDeps,
): Promise<unknown> => {
  switch (name) {
    case "scuttle_thread_launch":
      return launchThread(deps, session, Schema.decodeUnknownSync(LaunchArgs)(args));
    case "scuttle_thread_send":
      return sendToThread(deps, session, Schema.decodeUnknownSync(SendArgs)(args));
    case "scuttle_thread_wait":
      return waitForThreadTurn(deps, Schema.decodeUnknownSync(WaitArgs)(args));
    case "scuttle_thread_interrupt":
      return interruptThread(deps, session, Schema.decodeUnknownSync(InterruptArgs)(args));
    case "scuttle_submit_output":
      return submitOutput(deps.db, session, Schema.decodeUnknownSync(SubmitOutputArgs)(args).json);
    case "scuttle_thread_promote_to_agent":
      return promoteThreadToAgent(deps, session, Schema.decodeUnknownSync(PromoteArgs)(args));
    case "scuttle_thread_search":
      return searchThreads(deps.db, session, Schema.decodeUnknownSync(SearchArgs)(args));
    default:
      throw new Error(`Unknown thread orchestration tool "${name}".`);
  }
};
