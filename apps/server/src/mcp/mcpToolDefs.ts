import { CAPTAIN_MCP_TOOLS, askSchema } from "./captainMcpTools.ts";
import { AFTER_DISPATCH } from "../services/agent/agentAutonomy.ts";
import {
  AgentDelegationKind,
  BuiltInAgentModelRole,
  CUSTOM_ROLE_PATTERN,
  WorkerRuntimeMode,
} from "@scuttle/contracts";
import { DESIGN_MCP_TOOLS } from "./designToolDefs.ts";
import { DEVICE_MCP_TOOLS } from "./deviceMcpTools.ts";
import { DEV_SERVER_MCP_TOOLS } from "./devServerMcpTools.ts";
import { SELF_DEV_MCP_TOOLS } from "./selfDevMcpTools.ts";
import { MEDIA_MCP_TOOLS } from "./mediaMcpTools.ts";
import { PEER_MCP_TOOLS } from "./peerMcpTools.ts";
import { PREVIEW_MCP_TOOLS } from "./previewMcpTools.ts";
import { DELEGATION_MCP_TOOLS } from "./delegationMcpTools.ts";
import { PULL_REQUEST_MCP_TOOLS } from "./pullRequestMcpTools.ts";
import { PR_WATCH_MCP_TOOLS } from "./prWatchMcpTools.ts";
import { SPEECH_MCP_TOOLS } from "./speechMcpTools.ts";
import { SCHEDULE_MCP_TOOLS } from "./scheduleMcpTools.ts";
import { WORKTREE_MCP_TOOLS } from "./worktreeMcpTools.ts";
import { MODEL_STACK_TOOLS } from "./modelStackMcpTools.ts";
import { AGENT_ORCHESTRATION_MCP_TOOLS } from "./agentOrchestrationMcpTools.ts";
import { AGENT_CREATE_TOOL } from "./agentCreateMcpTool.ts";
import { GLOBAL_CONTEXT_MCP_TOOLS } from "./globalContextMcpTools.ts";
import { AGENT_RESOURCE_MCP_TOOLS } from "./agentResourceMcpTools.ts";
import { SCRATCHPAD_MCP_TOOLS } from "./scratchpadMcpTools.ts";
import { ENVIRONMENT_MCP_TOOLS } from "./environmentMcpTools.ts";
import { PROJECT_MCP_TOOLS } from "./projectMcpTools.ts";
import { THREAD_ORCHESTRATION_MCP_TOOLS } from "./threadOrchestrationMcpTools.ts";
import { THREAD_TRIAGE_MCP_TOOLS } from "./threadTriageMcpTools.ts";
import { SECRET_MCP_TOOLS } from "./secretMcpTools.ts";
import { EXTERNAL_MCP_MCP_TOOLS } from "./externalMcpMcpTools.ts";
import { HTML_PREVIEW_MCP_TOOLS } from "./htmlPreviewMcpTools.ts";
import { environmentId, keyProp, labelProp, obj, s, str } from "./toolSchema.ts";
import { VIZ_MCP_TOOLS } from "./vizToolDefs.ts";

export interface McpToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export const SCUTTLE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  ...VIZ_MCP_TOOLS,
  ...CAPTAIN_MCP_TOOLS,
  {
    name: "scuttle_perf_record",
    title: "Record Model Performance Rating",
    description:
      "Record an orchestrator quality rating (category, score 0-10, outcome pass/partial/fail, rework none/minor/major, notes) for a completed delegationId, turnId, or threadId. Scuttle automatically joins real measured tok/sec, durationMs, and costUsd.",
    inputSchema: obj(
      {
        runId: s,
        delegationId: s,
        turnId: s,
        threadId: s,
        providerId: s,
        model: s,
        category: {
          ...str(undefined, 1),
          description: "Task category, e.g. bugfix, feature, ui, refactor, review, research.",
        },
        score: { type: "number", minimum: 0, maximum: 10 },
        outcome: { type: "string", enum: ["pass", "partial", "fail"] },
        rework: { type: "string", enum: ["none", "minor", "major"] },
        notes: s,
      },
      ["category", "score", "outcome"],
    ),
  },
  {
    name: "scuttle_perf_query",
    title: "Query Model Performance Metrics",
    description:
      "Query per-model and per-category performance metrics (avg score, pass/partial/fail counts, avg/median tok/sec, avg duration, avg cost, and formatted summaryLines) so you can choose the right model from real measured data.",
    inputSchema: obj(
      {
        model: s,
        providerId: s,
        category: s,
        days: { type: "integer", minimum: 1 },
        limit: { type: "integer", minimum: 1 },
      },
      [],
    ),
  },
  {
    name: "scuttle_capabilities",
    title: "List Provider Capabilities",
    description:
      "List enabled provider instances (including multiple accounts), their models and effort levels, and recent measured performance highlights, and which model each astack role resolves to here with its source (`roleModels`; check it before delegating by role). Only providers that can take work are listed (the rest are named in `unavailableProviders`; pass `includeUnavailable: true` to include them). Each provider's models are capped at 8 (default model first), 1 for a provider that cannot take work; capped entries include `modelCount` and `modelsTruncated: true`. Antigravity providers are delegatable only from an Antigravity thread; `delegationBlockedReason` says so elsewhere. A model's `defaultEffort` is the provider's own default (Codex ships `low` for most models); pass `effort` to override. Pass `providerId` and/or `modelQuery` to get every matching model.",
    inputSchema: obj(
      {
        environmentId,
        category: { ...s, description: "Optional category filter for highlights." },
        providerId: { ...s, description: "Return only this provider instance, uncapped." },
        modelQuery: {
          ...s,
          description: "Case-insensitive substring match on model slug or name, uncapped.",
        },
        includeUnavailable: { type: "boolean", default: false },
      },
      [],
    ),
  },
  {
    name: "scuttle_delegate_task",
    title: "Delegate Task to Child Thread",
    description:
      "A project's lead gives all its code, file, command and web work to workers with this. Any other thread uses it for parallel, review or explicitly delegated work, and does a single focused task itself. Spawn a child thread (local or worktree isolation) on any enabled provider instance/model or astack tier/role. Workers can call this too, to add scouts and helpers that report back to them, up to 3 levels deep. Role `panel` or `council` (without providerId/model) starts one worker per configured seat, each on its own model in its own worktree (or the one shareWorktreeWith names) with its seat in the title and linked to the same issue, and returns `{multiSeat: true, role, delegations, links, warnings}` with one entry per seat; list every link. Any other role returns delegationId, childThreadId, a short key from the project's prefix (SCUT-42 in a project named Scuttle; issues share the counter), status, title, link, the resolved providerId/model/effort with modelSource (remote when the linked machine selects the model, arguments, role-tier, agent-profile, agent-default, or model-stack-off when the model stack is off in Settings), `warnings` ([{code, message}]; codes model_fallthrough, brief_files_missing (the brief names files your checkout has but the worker's worktree lacks; paths absent everywhere are treated as files to create), uncommitted_changes, helper_models_ignored, setup_failed, single_seat (a panel or council ran on one model), seat_failed (one seat did not start; the rest did), branch_mismatch (you passed a branch other than your current checkout branch)) only when something needs attention, `helperModels` when it is off, the worker's worktreePath and branch, and the linked issue's key, state, assignee, and link (linking assigns an unassigned issue to this agent). A role with no configured tier (see scuttle_capabilities roleModels.configured), or no role and no model, runs on your own model and effort, at your price: pass role nano or small (if configured), or providerId and model, for a cheaper worker. " +
      "While a worker is queued or running, repeating its title and brief, or its issueId, starts nothing and returns it with `existing: true`. Status `queued` is accepted. Each seat gets a queue position and reason and starts automatically. Never retry a queued dispatch. A new worktree path can still be preparing when this returns. Checkout and setup failures, plus late file warnings, reach you through scuttle_task_status and the wake-up message. " +
      AFTER_DISPATCH +
      " For larger fixes and follow-ups prefer a fresh worker. When referencing this subagent in your reply, include the returned `link` verbatim so the user can hover or click straight into it.",
    inputSchema: obj(
      {
        environmentId,
        projectId: {
          ...s,
          description:
            "Any project here or on a linked machine via environmentId. Remote-bound IDs select their machine automatically. Takes priority over cwd, scratch and Git origin matching.",
        },
        cwd: {
          ...s,
          description: "Existing project folder here or on a linked machine via environmentId.",
        },
        scratch: {
          type: "boolean",
          description: "Use scratch here or on a linked machine via environmentId.",
        },
        title: { ...str(undefined, 1), description: "Concise task title." },
        brief: {
          ...str(undefined, 1),
          description:
            "Self-contained assignment: goal, owned files, verification bar, report format.",
        },
        runtime: { type: "string", enum: ["local", "worktree"], default: "worktree" },
        runtimeMode: {
          type: "string",
          enum: [...WorkerRuntimeMode.literals],
          description:
            "approval-required (Ask) lets it read and pauses it for every edit, command and other tool call; auto-accept-edits lets it edit files and asks for shell commands and anything else; auto lets the provider judge routine work and asks only for what it escalates. Each prompt shows inline in your thread, and the user answers it there; scuttle_task_status `resolvedApprovals` and your wakeup report each answer. Omitted, it matches yours, and full access is inherited, never requested. A worker never runs looser than your thread: an approval-required thread always gets approval-required workers.",
        },
        providerId: { ...s, description: "Provider instance ID from scuttle_capabilities." },
        model: { ...s, description: "Target model slug." },
        effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
        helperModels: {
          type: "string",
          enum: ["off"],
          description:
            "Claude workers only: turn off Claude Code's advisor and its session-title call, which otherwise bill extra models inside the worker's runs (the advisor is often the costlier one). Default: off for exploration, verification, worker, coding, nano, small, medium, fast, and workhorse, and for a call with no role; on for design, large, xlarge, max, review, panel, and council.",
        },
        role: {
          type: "string",
          anyOf: [{ enum: [...BuiltInAgentModelRole.literals] }, { pattern: CUSTOM_ROLE_PATTERN }],
          description:
            "Choose coding, worker (default), exploration, verification, debugging, design, kernel, ml, hard, escalation, or a configured custom:<name>. Legacy sizes work. review selects one reviewer. panel and council start ordered groups.",
        },
        kind: { type: "string", enum: [...AgentDelegationKind.literals], default: "task" },
        branch: { ...s, description: "Optional base branch when runtime='worktree'." },
        headBranch: {
          ...s,
          description:
            "Optional name for the new branch the worker's worktree checks out (runtime='worktree'). Must not exist yet. Defaults to a generated name.",
        },
        shareWorktreeWith: {
          ...s,
          description:
            "Run the worker in an existing worktree, on its branch, so several workers build one PR: a crewmate's key (SCUT-4), delegationId, or childThreadId, or `self` for your own worktree. It sees that worktree's uncommitted work, so give each worker disjoint files. Replaces branch; not allowed with headBranch or runtime local.",
        },
        issueId: {
          ...s,
          description:
            "Link an issue by key (SCUT-3) or id; it moves from backlog or todo to in_progress now, and to in_review once every worker on it has settled (needs_you if none finished and one failed, todo if all were canceled). A follow-up message does not move it back. Left out, an agent's own delegation gets a new tracking issue, shared by every panel or council seat.",
        },
        allowSecondWorker: {
          type: "boolean",
          description:
            "Start one more worker on purpose. Panel, council, review and shareWorktreeWith never need it.",
        },
      },
      ["title", "brief"],
    ),
  },
  {
    name: "scuttle_task_status",
    title: "Check Delegated Task Status",
    description:
      "Check status, key, title, link, model, effort, helperModels (when set), summary, and real measured telemetry of a delegated task. `telemetry` describes the worker's latest run only (`scope: latestRun` and its `turnId`): tokensPerSecond is output tokens over that run's wall time, inputTokens excludes cached input (see cacheReadTokens), and costUsd is that run alone; runCount and totalCostUsd cover every run of the worker. cacheCreationTokens counts cache writes, and costByModel (Claude only) splits that run's costUsd across every model the harness billed, including helper or advisor models that the top-level token counts exclude; helperModels and helperCostUsd summarize the helper share of that run (`[]` and 0 when none ran; absent when the provider reports no per-model cost) (the harness does not report which feature called them). While the worker runs, `summary` is its latest progress paragraph (null with `summaryUnavailableReason` before it writes any), `currentActivity` names its current or last tool call, and `telemetry` is `scope: running` with elapsedMs, toolCalls, blockedOnParentMs, compactionCount and compactionDurationMs (context compactions in this run and the time they took, also in latestRun telemetry), and lastCallUsage (null with `tokensUnavailableReason` until the provider reports usage). Once settled, `summary` is its final report (the last 6,000 characters when longer); durationMs includes time blocked on a question, reported separately as blockedOnParentMs; helperCostWarning appears when helper models cost more than the worker's own. `startedAt` is the worker's first run and `runStartedAt` the latest. `contextBreakdown` splits the worker's current context tokens into system, tools, rules, skills, mcp, environment, and conversation (absent until the provider reports usage). `issue` carries a linked issue's key, state, and link. `pendingApprovals` lists permission prompts the worker waits on, each with its `approvalId` for `scuttle_task_approve` (the user can also answer them). `resolvedApprovals` lists the prompts the user already answered: title, command, outcome (`allowed`, `denied`, or `unknown` with the option the user chose in `choice`), and resolvedAt. Status `queued` includes queue.position and queue.reason (cap, cpu, memory or restart). It starts automatically, so do not retry. pressureOverride reports a bounded idle start; `needs_review` means it reported done but Scuttle could not verify the work (no real diff, no PR, or failing or unfinished checks), and `summary` starts with why. Do not poll it: Scuttle wakes you when the worker settles. Use the returned `link` verbatim when mentioning the subagent.",
    inputSchema: obj(
      { environmentId, delegationId: str(undefined, 1), childThreadId: str(undefined, 1) },
      [],
    ),
  },
  {
    name: "scuttle_task_cancel",
    title: "Cancel Delegated Task",
    description: "Cancel a running delegated task by delegationId.",
    inputSchema: obj({ environmentId, delegationId: str(undefined, 1), reason: s }, [
      "delegationId",
    ]),
  },
  {
    name: "scuttle_thread_list",
    title: "List Recent Threads",
    description:
      "List threads (recent first) in the current project or across all projects, including every agent's primary thread and workers. Walk all history with `cursor` (pass the returned `nextCursor`), filter with `since`/`until` (ISO 8601 on updatedAt), `threadRole` (agent-primary, worker, or thread), `agentId`, `archived` (all default, active, or only), and `query` (title, project, or branch substring). Each thread has `turnCount` to spot substantive chats, `threadRole`, the owning `agentId` (null for none), a worker's `delegationId` and `delegationStatus`, and a `link` to use verbatim. Returns `totalCount`, `hasMore`, and `nextCursor`.",
    inputSchema: obj(
      {
        environmentId,
        projectId: s,
        allProjects: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
        cursor: {
          ...str(undefined, 1),
          description: "Opaque nextCursor from an earlier scuttle_thread_list call.",
        },
        since: { ...s, description: "ISO 8601 lower bound on thread updatedAt." },
        until: { ...s, description: "ISO 8601 upper bound on thread updatedAt." },
        threadRole: { type: "string", enum: ["agent-primary", "worker", "thread"] },
        agentId: { ...str(undefined, 1), description: "Only threads owned by this agent." },
        archived: { type: "string", enum: ["all", "active", "only"], default: "all" },
        query: {
          ...s,
          description: "Case-insensitive substring match on title, project name, or branch.",
        },
      },
      [],
    ),
  },
  {
    name: "scuttle_thread_read",
    title: "Read Thread Turns",
    description:
      "Read turns of a thread by threadId, with `position`, `totalTurns`, `hasMore`, `earlierPosition`, and `nextPosition` pagination metadata. Default returns the newest `turnLimit` turns; paginate forward from the first turn with `afterPosition: -1` then `afterPosition: nextPosition`, or backward with `beforePosition: earlierPosition`. `view: 'messages'` returns clean conversation turns without raw activities/thinking (add `includeActivities: 'summary'` for tool call summaries); `view: 'activity'` includes full activities, approvals, and thinkingText. `compact: true` drops activities, thinking, and progress lines and truncates the prompt. Cap long messages with `maxCharsPerTurn`; when `textTruncated`/`nextTextOffset` appear, fetch the rest with `turnId` and `textOffset` (default cap 8000). For a delegated worker, `title` and `delegation` identify the task; `parentQuestions` holds its questions to the parent. Each turn's `lastCallUsage` covers only its final API call; `costUsd` is per turn.",
    inputSchema: obj(
      {
        environmentId,
        threadId: str(undefined, 1),
        turnLimit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
        compact: { type: "boolean", default: false },
        includeActivities: { type: "string", enum: ["none", "summary"], default: "none" },
        view: {
          type: "string",
          enum: ["messages", "activity"],
          description: "messages omits raw tool activities/thinking; activity includes them fully.",
        },
        beforePosition: {
          type: "integer",
          minimum: 0,
          description: "Return turns with position < beforePosition (newest window).",
        },
        afterPosition: {
          type: "integer",
          minimum: -1,
          description:
            "Return turns with position > afterPosition (ascending); -1 starts at first.",
        },
        maxCharsPerTurn: {
          type: "integer",
          minimum: 200,
          maximum: 40000,
          description: "Cap userMessage and assistantMessage characters per turn.",
        },
        turnId: {
          ...str(undefined, 1),
          description: "Read one turn, for textOffset continuation.",
        },
        textOffset: {
          type: "integer",
          minimum: 0,
          description: "Character offset into turnId text (use nextTextOffset).",
        },
      },
      ["threadId"],
    ),
  },
  {
    name: "scuttle_ask_user",
    title: "Ask User Structured Questions",
    description:
      "Pass ask to save a decision in Needs You, or questions to ask the user 1-4 single-select, multi-select, or free-text questions in Scuttle's question card. Use when a decision needs the user, instead of asking in plain text. Outside a worker the call returns at once. Continue independent work. End your turn when nothing else can proceed. Answers arrive as the user's next message.",
    inputSchema: obj(
      {
        ask: askSchema,
        title: { ...labelProp, description: "Short card title." },
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          items: obj(
            {
              id: { ...keyProp, description: "Stable key for the answer." },
              header: { ...str(40, 1), description: "Short chip label (e.g. 'Auth', 'Scope')." },
              question: { ...str(1000, 1), description: "Clear question text." },
              options: {
                type: "array",
                minItems: 2,
                maxItems: 6,
                items: obj(
                  {
                    label: { ...str(200, 1), description: "Concise choice label." },
                    description: str(400),
                  },
                  ["label"],
                ),
              },
              multiSelect: { type: "boolean", default: false },
              allowCustom: { type: "boolean", default: true },
            },
            ["question", "options"],
          ),
        },
      },
      [],
    ),
  },
  ...MEDIA_MCP_TOOLS,
  ...SPEECH_MCP_TOOLS,
  ...PEER_MCP_TOOLS,
  ...PREVIEW_MCP_TOOLS,
  ...PR_WATCH_MCP_TOOLS,
  ...PULL_REQUEST_MCP_TOOLS,
  ...SCHEDULE_MCP_TOOLS,
  ...WORKTREE_MCP_TOOLS,
  ...DELEGATION_MCP_TOOLS,
  ...DESIGN_MCP_TOOLS,
  AGENT_CREATE_TOOL,
  ...AGENT_ORCHESTRATION_MCP_TOOLS,
  ...MODEL_STACK_TOOLS,
  ...AGENT_RESOURCE_MCP_TOOLS,
  ...SCRATCHPAD_MCP_TOOLS,
  ...GLOBAL_CONTEXT_MCP_TOOLS,
  ...THREAD_ORCHESTRATION_MCP_TOOLS,
  ...PROJECT_MCP_TOOLS,
  ...THREAD_TRIAGE_MCP_TOOLS,
  ...ENVIRONMENT_MCP_TOOLS,
  ...SECRET_MCP_TOOLS,
  ...EXTERNAL_MCP_MCP_TOOLS,
  ...HTML_PREVIEW_MCP_TOOLS,
  ...DEVICE_MCP_TOOLS,
  ...DEV_SERVER_MCP_TOOLS,
  ...SELF_DEV_MCP_TOOLS,
];

export const SCUTTLE_MCP_TOOL_NAMES = SCUTTLE_MCP_TOOLS.map((tool) => tool.name);

const PERF_MCP_TOOL_NAMES: ReadonlySet<string> = new Set([
  "scuttle_perf_record",
  "scuttle_perf_query",
]);

const LISTED_MCP_TOOLS_WITHOUT_PERF: ReadonlyArray<McpToolDefinition> = SCUTTLE_MCP_TOOLS.filter(
  (tool) => !PERF_MCP_TOOL_NAMES.has(tool.name),
);

const LISTED_MCP_TOOL_NAMES_WITH_PERF: ReadonlySet<string> = new Set(SCUTTLE_MCP_TOOL_NAMES);
const LISTED_MCP_TOOL_NAMES_WITHOUT_PERF: ReadonlySet<string> = new Set(
  LISTED_MCP_TOOLS_WITHOUT_PERF.map((tool) => tool.name),
);

export const listedMcpTools = (perfTrackingEnabled: boolean): ReadonlyArray<McpToolDefinition> =>
  perfTrackingEnabled ? SCUTTLE_MCP_TOOLS : LISTED_MCP_TOOLS_WITHOUT_PERF;

export const listedMcpToolNames = (perfTrackingEnabled: boolean): ReadonlySet<string> =>
  perfTrackingEnabled ? LISTED_MCP_TOOL_NAMES_WITH_PERF : LISTED_MCP_TOOL_NAMES_WITHOUT_PERF;
