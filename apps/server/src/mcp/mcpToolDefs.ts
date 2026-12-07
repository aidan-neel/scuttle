import { omitUndefined } from "@scuttle/shared/object";
import { AgentDelegationKind, AgentModelRole, WorkerRuntimeMode } from "@scuttle/contracts";
import { DESIGN_MCP_TOOLS } from "./designToolDefs.ts";
import { MEDIA_MCP_TOOLS } from "./mediaMcpTools.ts";
import { PEER_MCP_TOOLS } from "./peerMcpTools.ts";
import { PREVIEW_MCP_TOOLS } from "./previewMcpTools.ts";
import { DELEGATION_MCP_TOOLS } from "./delegationMcpTools.ts";
import { PULL_REQUEST_MCP_TOOLS } from "./pullRequestMcpTools.ts";
import { PR_WATCH_MCP_TOOLS } from "./prWatchMcpTools.ts";
import { SCHEDULE_MCP_TOOLS } from "./scheduleMcpTools.ts";
import { WORKTREE_MCP_TOOLS } from "./worktreeMcpTools.ts";
import { AGENT_RESOURCE_MCP_TOOLS } from "./agentResourceMcpTools.ts";
import { SCRATCHPAD_MCP_TOOLS } from "./scratchpadMcpTools.ts";
import { ENVIRONMENT_MCP_TOOLS } from "./environmentMcpTools.ts";
import { THREAD_ORCHESTRATION_MCP_TOOLS } from "./threadOrchestrationMcpTools.ts";
import { THREAD_TRIAGE_MCP_TOOLS } from "./threadTriageMcpTools.ts";
import { SECRET_MCP_TOOLS } from "./secretMcpTools.ts";
import { EXTERNAL_MCP_MCP_TOOLS } from "./externalMcpMcpTools.ts";
import { HTML_PREVIEW_MCP_TOOLS } from "./htmlPreviewMcpTools.ts";

export interface McpToolDefinition {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

const s = { type: "string" };
const str = (maxLength?: number, minLength?: number) => ({
  ...s,
  ...omitUndefined({ minLength, maxLength }),
});
const keyProp = str(120, 1);
const labelProp = str(200);
const bodyProp = str(4000);
const toneProp = {
  type: "string",
  enum: ["neutral", "primary", "success", "warning", "danger"],
  description: "Semantic tone synced to all Scuttle themes. Never hardcode hex colors.",
};
const filterKeyProp = {
  ...keyProp,
  description: "Shared filter dimension wired to table filterTags or filterColumn.",
};
const arr = (items: unknown, maxItems: number) => ({ type: "array", maxItems, items });
const obj = (
  properties: Record<string, unknown>,
  required: ReadonlyArray<string>,
  description?: string,
) => ({
  type: "object",
  ...(description ? { description } : {}),
  properties,
  required,
});

const VIZ_BLOCKS_SCHEMA = arr(
  {
    oneOf: [
      obj(
        {
          kind: { const: "kpis" },
          items: arr(
            obj(
              {
                id: keyProp,
                label: labelProp,
                value: { type: ["number", "string"] },
                delta: labelProp,
                tone: toneProp,
                note: labelProp,
                sparkline: arr({ type: "number" }, 120),
                filterKey: filterKeyProp,
                filterValue: labelProp,
              },
              ["label", "value"],
            ),
            12,
          ),
        },
        ["kind", "items"],
      ),
      obj(
        {
          kind: { const: "chart" },
          title: labelProp,
          subtitle: labelProp,
          chartType: {
            type: "string",
            enum: ["bar", "horizontal-bar", "stacked-bar", "line", "area", "donut"],
          },
          unit: str(24),
          categories: arr(labelProp, 500),
          series: arr(
            obj(
              {
                id: keyProp,
                label: labelProp,
                tone: toneProp,
                values: arr({ type: "number" }, 500),
              },
              ["id", "label", "values"],
            ),
            12,
          ),
          filterKey: filterKeyProp,
          height: { type: "number", minimum: 120, maximum: 640 },
        },
        ["kind", "chartType", "series"],
      ),
      obj(
        {
          kind: { const: "table" },
          title: labelProp,
          searchable: { type: "boolean" },
          filterColumn: filterKeyProp,
          columns: arr(
            obj(
              {
                key: keyProp,
                label: labelProp,
                align: { type: "string", enum: ["left", "right"] },
                kind: { type: "string", enum: ["text", "number", "badge", "bar", "code"] },
              },
              ["key", "label"],
            ),
            16,
          ),
          rows: arr(
            obj(
              {
                id: keyProp,
                cells: { type: "object", additionalProperties: { type: ["number", "string"] } },
                tone: toneProp,
                filterTags: { type: "object", additionalProperties: labelProp },
                detail: bodyProp,
              },
              ["id", "cells"],
            ),
            1000,
          ),
        },
        ["kind", "columns", "rows"],
      ),
      obj(
        {
          kind: { const: "comparison" },
          title: labelProp,
          columns: arr(labelProp, 6),
          items: arr(
            obj(
              {
                id: keyProp,
                title: labelProp,
                subtitle: labelProp,
                status: labelProp,
                tone: toneProp,
                metric: labelProp,
                detail: bodyProp,
                group: labelProp,
              },
              ["id", "title", "status"],
            ),
            200,
          ),
        },
        ["kind", "items"],
      ),
      obj(
        {
          kind: { const: "flow" },
          title: labelProp,
          direction: { type: "string", enum: ["horizontal", "vertical"] },
          nodes: arr(
            obj(
              {
                id: keyProp,
                label: labelProp,
                sublabel: labelProp,
                tone: toneProp,
                badge: str(40),
                detail: bodyProp,
                group: labelProp,
              },
              ["id", "label"],
            ),
            80,
          ),
          edges: arr(
            obj({ from: keyProp, to: keyProp, label: str(60), dashed: { type: "boolean" } }, [
              "from",
              "to",
            ]),
            200,
          ),
        },
        ["kind", "nodes", "edges"],
      ),
      obj({ kind: { const: "callout" }, tone: toneProp, title: labelProp, body: bodyProp }, [
        "kind",
        "body",
      ]),
    ],
  },
  24,
);

const VIZ_SPEC_PROPERTIES = {
  mode: {
    type: "string",
    enum: ["structured", "sandbox"],
    description:
      "Always prefer 'structured'. Use 'sandbox' only for custom simulations or canvases structured blocks cannot express.",
  },
  title: { ...labelProp, description: "Short, clear title." },
  subtitle: { ...labelProp, description: "Optional crisp context line." },
  takeaway: { ...str(400), description: "1-2 concise sentences stating the key insight." },
  tabs: {
    ...arr(
      obj({ id: keyProp, label: labelProp, badge: str(40), blocks: VIZ_BLOCKS_SCHEMA }, [
        "id",
        "label",
        "blocks",
      ]),
      8,
    ),
    description: "Split multi-view visuals into tabs rather than long vertical walls.",
  },
  blocks: VIZ_BLOCKS_SCHEMA,
  html: {
    ...str(200000, 1),
    description: "Required only for mode='sandbox'. Never hardcode dark/light hex backgrounds.",
  },
  height: { type: "number", minimum: 80, maximum: 1600 },
};

const VIZ_GUIDANCE = [
  "Prefer mode: 'structured' over mode: 'sandbox' for crisp, theme-synced native UI.",
  "Use semantic tones ('neutral', 'primary', 'success', 'warning', 'danger') so obsidian, nord, espresso, daylight, and paper themes all render natively—never hardcode hex colors.",
  "Keep labels scannable, lead with a 1-2 line takeaway, use sparklines on KPIs, bar columns in tables, detail fields for click-to-expand context, and tabs for multi-view layouts.",
  "Wire filterKey/filterValue on KPIs and filterKey on charts to matching table filterTags or filterColumn for instant click-to-filter interactivity.",
].join(" ");

export const SCUTTLE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_viz_render",
    title: "Render Scuttle Visualization",
    description: `Render a native, theme-synced, interactive visualization directly in Scuttle. ${VIZ_GUIDANCE}`,
    inputSchema: obj(VIZ_SPEC_PROPERTIES, ["mode", "title"]),
  },
  {
    name: "scuttle_viz_update",
    title: "Update Scuttle Visualization",
    description: `Live-update an existing visualization by vizId with an updated title or spec. ${VIZ_GUIDANCE}`,
    inputSchema: obj(
      {
        vizId: { ...str(undefined, 1), description: "Visualization ID from scuttle_viz_render." },
        title: { ...labelProp, description: "Optional replacement title." },
        spec: obj(VIZ_SPEC_PROPERTIES, ["mode", "title"], "Optional replacement ScuttleVizSpec."),
      },
      ["vizId"],
    ),
  },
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
      "List enabled provider instances (including multi-account instances and installed ACP Registry agents), their models and effort levels, and recent measured performance highlights, and which model each astack role resolves to here with its source (`roleModels`; check it before delegating by role). Only providers that can take work are listed (the rest are named in `unavailableProviders`; pass `includeUnavailable: true` to include them). Each provider's models are capped at 8 (default model first), 1 for a provider that cannot take work; capped entries include `modelCount` and `modelsTruncated: true`. Antigravity providers are delegatable only from an Antigravity thread; `delegationBlockedReason` says so elsewhere. A model's `defaultEffort` is the provider's own default (Codex ships `low` for most models); pass `effort` to override. Pass `providerId` and/or `modelQuery` to get every matching model.",
    inputSchema: obj(
      {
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
      "Spawn a child thread (local or worktree isolation) on any enabled provider instance/model or astack tier/role. Workers can call this too, to add scouts and helpers that report back to them, up to 3 levels deep. Role `panel` or `council` (without providerId/model) starts one worker per configured seat, each on its own model in its own worktree (or the one shareWorktreeWith names) with its seat in the title and linked to the same issue, and returns `{multiSeat: true, role, delegations, links, warnings}` with one entry per seat; list every link, end your turn, and Scuttle wakes you once when all seats settle. Any other role returns delegationId, childThreadId, a short key from the project's prefix (SCUT-42 in a project named Scuttle; issues share the counter), status, title, link, the resolved providerId/model/effort with modelSource (arguments, role-tier, agent-profile, agent-default, or model-stack-off when the model stack is off in Settings), `warnings` ([{code, message}]; codes model_fallthrough, brief_files_missing (the brief names files your checkout has but the worker's worktree lacks; paths absent everywhere are treated as files to create), uncommitted_changes, helper_models_ignored, setup_failed, single_seat (a panel or council ran on one model), seat_failed (one seat did not start; the rest did), branch_mismatch (you passed a branch other than your current checkout branch)) only when something needs attention, `helperModels` when it is off, the worker's worktreePath and branch, and the linked issue's key, state, assignee, and link (linking assigns an unassigned issue to this agent). A role with no configured tier (see scuttle_capabilities roleModels.configured), or no role and no model, runs on your own model and effort, at your price: pass role nano or small (if configured), or providerId and model, for a cheaper worker. Then end your turn without polling: Scuttle wakes this thread as workers it started settle, or as soon as one asks a question. For fixes and follow-ups prefer a fresh worker. When referencing this subagent in your reply, include the returned `link` verbatim so the user can hover or click straight into it.",
    inputSchema: obj(
      {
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
            "Claude workers only: turn off Claude Code's advisor and its session-title call, which otherwise bill extra models inside the worker's runs (the advisor is often the costlier one). Default: off for nano, small, medium, fast, and workhorse, and for a call with no role; on for design, large, xlarge, max, review, panel, and council.",
        },
        role: {
          type: "string",
          enum: [...AgentModelRole.literals],
          description:
            "Optional astack tier/role when providerId/model omitted: nano (read-only lookups), small (routine edits, verification), medium (default), design (UI), large/xlarge/max (hard problems), panel/council (independent review, one worker per seat).",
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
            "Link an issue by key (SCUT-3) or id; it moves from backlog or todo to in_progress now, and to in_review once every worker on it has settled. A follow-up message does not move it back.",
        },
      },
      ["title", "brief"],
    ),
  },
  {
    name: "scuttle_task_status",
    title: "Check Delegated Task Status",
    description:
      "Check status, key, title, link, model, effort, helperModels (when set), summary, and real measured telemetry of a delegated task. `telemetry` describes the worker's latest run only (`scope: latestRun` and its `turnId`): tokensPerSecond is output tokens over that run's wall time, inputTokens excludes cached input (see cacheReadTokens), and costUsd is that run alone; runCount and totalCostUsd cover every run of the worker. cacheCreationTokens counts cache writes, and costByModel (Claude only) splits that run's costUsd across every model the harness billed, including helper or advisor models that the top-level token counts exclude; helperModels and helperCostUsd summarize the helper share of that run (`[]` and 0 when none ran; absent when the provider reports no per-model cost) (the harness does not report which feature called them). While the worker runs, `summary` is its latest progress paragraph (null with `summaryUnavailableReason` before it writes any), `currentActivity` names its current or last tool call, and `telemetry` is `scope: running` with elapsedMs, toolCalls, blockedOnParentMs, compactionCount and compactionDurationMs (context compactions in this run and the time they took, also in latestRun telemetry), and lastCallUsage (null with `tokensUnavailableReason` until the provider reports usage). Once settled, `summary` is its final report (the last 6,000 characters when longer); durationMs includes time blocked on a question, reported separately as blockedOnParentMs; helperCostWarning appears when helper models cost more than the worker's own. `startedAt` is the worker's first run and `runStartedAt` the latest. `issue` carries a linked issue's key, state, and link. `pendingApprovals` lists permission prompts the worker waits on, which only the user can answer. `resolvedApprovals` lists the prompts the user already answered: title, command, outcome (`allowed`, `denied`, or `unknown` with the option the user chose in `choice`), and resolvedAt. Status `queued` means a restart stopped the worker and it resumes on its own; `needs_review` means it reported done but Scuttle could not verify the work (no real diff, no PR, or failing or unfinished checks), and `summary` starts with why. Do not poll it: Scuttle wakes you when the worker settles. Use the returned `link` verbatim when mentioning the subagent.",
    inputSchema: obj({ delegationId: str(undefined, 1), childThreadId: str(undefined, 1) }, []),
  },
  {
    name: "scuttle_task_cancel",
    title: "Cancel Delegated Task",
    description: "Cancel a running delegated task by delegationId.",
    inputSchema: obj({ delegationId: str(undefined, 1), reason: s }, ["delegationId"]),
  },
  {
    name: "scuttle_thread_list",
    title: "List Recent Threads",
    description:
      "List recent threads in the current project or across all projects, including every agent's primary thread and workers. Each thread has `threadRole` (agent-primary, worker, or thread), the owning `agentId` (null for none), a worker's `delegationId` and `delegationStatus`, and a `link` to use verbatim when mentioning it. Removing an agent deletes its threads, so a listed `agentId` always belongs to an existing agent.",
    inputSchema: obj(
      {
        projectId: s,
        allProjects: { type: "boolean", default: false },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
      [],
    ),
  },
  {
    name: "scuttle_thread_read",
    title: "Read Thread Turns",
    description:
      "Read recent turns of a thread by threadId. For a delegated worker, `title` is the task title and `delegation` carries its key and status. Pass `compact: true` to drop activities, thinking, and mid-turn progress lines (assistantMessage is the final message) and truncate the echoed prompt (defaults to the last 3 turns); add `includeActivities: 'summary'` for each turn's tool calls. A worker's questions to its parent and the answers appear as `parentQuestions` on the turn that asked. Each turn's `lastCallUsage` covers only its final API call (what fills the context window); for a whole run's tokens and cost use scuttle_task_status telemetry. `costUsd` is per turn.",
    inputSchema: obj(
      {
        threadId: str(undefined, 1),
        turnLimit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
        compact: { type: "boolean", default: false },
        includeActivities: { type: "string", enum: ["none", "summary"], default: "none" },
      },
      ["threadId"],
    ),
  },
  {
    name: "scuttle_ask_user",
    title: "Ask User Structured Questions",
    description:
      "Ask the user 1-4 structured single-select, multi-select, or free-text questions in Scuttle's native input UI and wait for their answers. Use when a decision genuinely needs user input rather than dumping a wall of questions in plain text.",
    inputSchema: obj(
      {
        title: { ...labelProp, description: "Optional short title for the prompt." },
        questions: {
          type: "array",
          minItems: 1,
          maxItems: 4,
          items: obj(
            {
              id: { ...keyProp, description: "Optional stable key for this question's answer." },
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
      ["questions"],
    ),
  },
  ...MEDIA_MCP_TOOLS,
  ...PEER_MCP_TOOLS,
  ...PREVIEW_MCP_TOOLS,
  ...PR_WATCH_MCP_TOOLS,
  ...PULL_REQUEST_MCP_TOOLS,
  ...SCHEDULE_MCP_TOOLS,
  ...WORKTREE_MCP_TOOLS,
  ...DELEGATION_MCP_TOOLS,
  ...DESIGN_MCP_TOOLS,
  ...AGENT_RESOURCE_MCP_TOOLS,
  ...SCRATCHPAD_MCP_TOOLS,
  ...THREAD_ORCHESTRATION_MCP_TOOLS,
  ...THREAD_TRIAGE_MCP_TOOLS,
  ...ENVIRONMENT_MCP_TOOLS,
  ...SECRET_MCP_TOOLS,
  ...EXTERNAL_MCP_MCP_TOOLS,
  ...HTML_PREVIEW_MCP_TOOLS,
];

export const SCUTTLE_MCP_TOOL_NAMES = SCUTTLE_MCP_TOOLS.map((tool) => tool.name);
