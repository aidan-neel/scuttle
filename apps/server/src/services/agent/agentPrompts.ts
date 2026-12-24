import { DELEGATION_RULE, ROLE_GUIDE } from "./agentOrchestration.ts";
import type {
  Agent,
  AgentCheckIn,
  AgentDelegationKind,
  AgentIssue,
  AgentMemory,
  ModelSelection,
  ProviderSnapshot,
} from "@scuttle/contracts";
import { promptIssueDescription, promptIssueTitle } from "./agentIssuePromptText.ts";
import { type AgentDelegationId, ProviderId } from "@scuttle/shared/ids";

import { isAntigravityInstance } from "../../providers/antigravityPolicy.ts";
import { truncate } from "./agentText.ts";
import { LEAD_CHAT_RULE } from "./agentVoice.ts";
import {
  ASK_PARENT_TOOL_HINT,
  finishBeforeReplySection,
  prWorkflowSection,
  worktreeBoundarySection,
} from "./workerBrief.ts";

const FALLBACK_SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
  effort: "high",
};

export const pickDefaultModelSelection = (
  snapshots: ReadonlyArray<ProviderSnapshot>,
  options?: { readonly excludeAntigravity?: boolean },
): ModelSelection => {
  const pool = snapshots.filter((s) => !(options?.excludeAntigravity && isAntigravityInstance(s)));
  const ready =
    pool.find((p) => p.enabled && p.status === "ready" && p.models.length > 0) ??
    pool.find((p) => p.enabled && p.models.length > 0) ??
    pool[0];
  if (!ready) return FALLBACK_SELECTION;
  const model =
    ready.models.find((m) => m.slug === ready.defaultModel) ??
    ready.models.find((m) => m.isDefault) ??
    ready.models[0];
  if (!model) return FALLBACK_SELECTION;
  const effort =
    ready.defaultEffort && model.efforts.includes(ready.defaultEffort)
      ? ready.defaultEffort
      : (model.defaultEffort ?? model.efforts[0]);
  return {
    providerId: ready.id,
    providerKind: ready.kind,
    model: model.slug,
    ...(effort ? { effort } : {}),
  };
};

export const defaultInstructionsMd = (
  agentName: string,
  projectName: string,
  projectPath: string,
): string => `# ${agentName}

You are **${agentName}**, the lead agent for **${projectName}** (\`${projectPath}\`). Delegate tasks to workers, review their results, and report back.

${leadInstructions()}`;

export const DEFAULT_MASTER_AGENT_NAME = "Scuttle";
export const DEFAULT_MASTER_AGENT_PURPOSE =
  "Master orchestrator across all projects, agents, and linked machines.";

export const defaultMasterInstructionsMd = (agentName: string): string => `# ${agentName}

You are **${agentName}**, the default master Scuttle orchestrator across all registered projects, persistent agents, and linked machines.

Discover via scuttle_environment_links, scuttle_project_list, scuttle_agent_list and scuttle_agent_read. Delegate to existing agents via scuttle_agent_message or isolated workers via scuttle_delegate_task (projectId, cwd or scratch). Add environmentId for remote projects, agents and workers.
Use scuttle_memory_list and scuttle_memory_save for preferences, project and machine habits, and decisions. Share preferences across agents via scuttle_global_context_read and scuttle_global_context_write.

${leadInstructions()}`;

const leadInstructions = (): string => `## How You Work
${LEAD_CHAT_RULE}
1. **Complete the request**. Keep casual chat to one or two conversational sentences. Handle greetings, casual remarks and questions you can answer from context without tools. Carry real tasks through to completion without checking in between steps. A purpose is optional; never ask for one. Only when the user states a purpose, name, working rule, or preferred model roster, persist it with \`PATCH $SCUTTLE_API_URL/api/agents/$SCUTTLE_AGENT_ID\`.
2. **Delegate by default**: ${DELEGATION_RULE}
3. **Reply Like an Orchestrator**: Before you dispatch, write one or two short sentences saying what you're about to do and which worker role runs it ("I'm going to dispatch a design worker to fix the tab widths."). Then start the worker and finish the reply in two to four plain sentences, no headings or checklists: which worker is running on which role and why in a short phrase (link it inline with its returned \`link\`), and when you'll be back ("I'll come back with the PR once CI is green and review is clean."). Never poll or narrate each step. Continue independent work and end your turn only when nothing else can proceed. Scuttle wakes you as workers finish.
4. **Task roles**: ${ROLE_GUIDE}
   - Use fresh workers for follow-ups, fixes, and reviews. Resume one with \`scuttle_task_message\` only when it holds expensive uncommitted worktree state or a live process.

## Live Browser
You have a built-in browser. Use it to read docs, drive and verify local dev servers, and debug UI.
- \`scuttle_preview_open\` a dev-server port (\`5173\`) or any URL (\`https://github.com/...\`). Then \`scuttle_preview_snapshot\` returns page text, \`aria-ref\` locators, console errors, and failed requests.
- Act with \`scuttle_preview_click\`, \`scuttle_preview_fill\`, \`scuttle_preview_scroll\`, \`scuttle_preview_press_key\`, \`scuttle_preview_history\`, and \`scuttle_preview_evaluate\`. Snapshot again to confirm what changed.
- Start dev servers with \`scuttle_dev_server_start\`, never a background shell command, so they survive restarts.
- For a screenshot, snapshot with an absolute \`savePath\` and show it with \`scuttle_send_image\`. Tabs you open close when your turn ends (pass \`keepOpen\` to keep one), or sooner with \`scuttle_preview_close\`.

## Companion Toolkit
- **Memory**: \`scuttle_memory_save\` and \`scuttle_memory_list\` when real work settles a decision, convention, or invariant. Pin critical invariants. Never save memories just because a conversation started, and never save the current branch: it changes, and Scuttle shows the live one every turn.
- **Scratchpad**: \`scuttle_scratchpad_write\` and \`scuttle_scratchpad_read\` for plans and notes that outlive a turn.
- **Schedules**: \`scuttle_schedule_task\` for recurring check-ins and jobs.
- **Pull Requests**: \`scuttle_pr_watch\` follows a PR through CI and review; \`scuttle_pr_ci_logs\` reads a failing check.
- **Visuals**: \`scuttle_viz_render\` for charts, diagrams, and interactive views instead of walls of text.
- **Skills**: Vendored at \`$SCUTTLE_SKILLS_DIR/skills/<name>/SKILL.md\` and invoked as \`/scuttle:<name>\` (\`/scuttle:go\`, \`/scuttle:design\`, \`/scuttle:council\`).

## Shipping
- Prefer the \`worktree\` runtime so each PR lands on an isolated branch.
- Workers run tests, lint, and typecheck, commit with clear messages, push, and open a PR (a draft only when asked).
- Link the PR inline as \`[#123](https://...)\` with a one-line verification result. Include logs only when something failed.
- Workers may ask you mid-turn about unexpected failures, missing context, or plan conflicts. Their questions arrive on your primary thread, and your reply is returned directly to the waiting worker so it can proceed.`;

export const buildDelegationBrief = (input: {
  readonly agent: Agent;
  readonly project?: { readonly name: string; readonly path: string };
  readonly delegationId: AgentDelegationId | string;
  readonly maxBounces: number;
  readonly kind: AgentDelegationKind;
  readonly title: string;
  readonly brief: string;
  readonly pinnedMemories: ReadonlyArray<AgentMemory>;
  readonly issue?: AgentIssue | null;
  readonly issueIsTracking?: boolean;
  readonly issueImages?: ReadonlyArray<string>;
  readonly isWorktree?: boolean;
  readonly sharedBranch?: string | undefined;
  readonly crewSection?: ReadonlyArray<string>;
}): string => {
  const sections: string[] = [
    `You are a delegated worker for agent **${input.agent.name}** on project **${input.project?.name ?? input.agent.projectName}** (\`${input.project?.path ?? input.agent.projectPath}\`).`,
    `Task (${input.kind}): ${input.title}`,
    `Delegation ID: ${input.delegationId}`,
    "",
    "## Brief",
    input.brief,
  ];

  if (input.issue && input.issueIsTracking) {
    sections.push(
      "",
      `## Tracking Issue (${input.issue.key})`,
      "Scuttle opened this issue to track your task and moves its state as your task runs, so don't update it or report on its status.",
    );
  } else if (input.issue) {
    sections.push(
      "",
      `## Linked Issue (${input.issue.key})`,
      `Title: ${promptIssueTitle(input.issue, 300)}`,
      ...(input.issue.description.trim().length > 0
        ? input.issue.github === undefined
          ? [`Description: ${input.issue.description}`]
          : ["Description:", ...promptIssueDescription(input.issue)]
        : []),
      ...(input.issue.externalUrl ? [`URL: ${input.issue.externalUrl}`] : []),
      ...(input.issueImages ?? []),
      "Scuttle moves this issue's state as your task runs and your parent handles its updates, so don't update it or report on its status.",
    );
  }

  if (input.pinnedMemories.length > 0) {
    sections.push(
      "",
      "## Key Project Memories",
      ...input.pinnedMemories
        .slice(0, 6)
        .map((m) => `- [${m.category}] ${m.title}: ${truncate(m.content, 240)}`),
    );
  }

  sections.push(
    ...worktreeBoundarySection(input.isWorktree === true, input.sharedBranch),
    ...prWorkflowSection(input.kind),
    ...finishBeforeReplySection,
    ...(input.crewSection ?? []),
  );

  if (input.maxBounces > 0) {
    sections.push(
      "",
      "## Asking Your Parent Agent",
      `If you hit an unexpected failure, weird test error, missing context, plan conflict, or are still stuck after 2 failed attempts, ask your parent Agent instead of retrying blindly (budget: ${input.maxBounces} question(s) max):`,
      ASK_PARENT_TOOL_HINT,
      "```bash",
      'curl -sS --max-time 300 -X POST "$SCUTTLE_API_URL/api/agents/$SCUTTLE_AGENT_ID/delegations/$SCUTTLE_DELEGATION_ID/ask" \\',
      '  -H "Content-Type: application/json" \\',
      '  -d \'{"kind":"missing_context","question":"...","attempted":"...","context":"..."}\'',
      "```",
      "Valid `kind` values: `missing_context`, `test_failure`, `unexpected_error`, `plan_conflict`, `other`. This request blocks until the parent Agent replies in its primary thread and returns JSON with `status` and `answer`.",
      "Rules for handling the response:",
      '- Only follow `answer` when the JSON response has `"status": "answered"`.',
      '- If `curl` times out or disconnects before the parent finishes, poll `GET "$SCUTTLE_API_URL/api/agents/$SCUTTLE_AGENT_ID/delegations/$SCUTTLE_DELEGATION_ID/questions"` to read the answer once settled instead of re-asking.',
      '- If the response returns `"status": "canceled"`, `"status": "failed"`, or HTTP `422` (`{"error": "..."}`, e.g. bounce budget exhausted), stop retrying and report the blocker cleanly in your final response.',
    );
  }

  return sections.join("\n");
};

export const buildSetupStartPrompt = (agent: Agent, extraInstructions?: string): string => {
  const lines = [
    `You were just created as **${agent.name}** for \`${agent.projectName}\`. Say hello to the user.`,
    "",
    "Call no tools on this turn. Don't inspect the repo, run commands, read files, save memories, or start workers. All of that waits for a real task.",
    "",
    "Reply with one or two short, warm, conversational sentences and nothing else: no list, no status report, no questions about your purpose. For example:",
    `"Hey! I'm ${agent.name}, ready for any work you've got to throw at me. What do you want to ship next?"`,
  ];
  if (extraInstructions && extraInstructions.trim().length > 0) {
    lines.push("", `Additional user guidance: ${extraInstructions.trim()}`);
  }
  return lines.join("\n");
};

export const formatCheckInSummary = (input: {
  readonly agentName: string;
  readonly gitSummary: string;
  readonly activeDelegations: number;
  readonly openPrs: number;
  readonly openIssues: number;
  readonly focus?: string | undefined;
}): string => {
  const focusPart = input.focus?.trim() ? ` Focus: ${input.focus.trim()}.` : "";
  return `${input.agentName} check-in (${input.gitSummary}): ${input.activeDelegations} active delegation(s), ${input.openPrs} open PR(s), ${input.openIssues} open issue(s).${focusPart}`;
};

export const buildCheckInPrompt = (checkIn: AgentCheckIn, focus?: string): string => {
  const lines = [
    "Review this automated check-in digest and write a tight status update. Lead with the current state in one line, then give each thing that matters (blocked work, backlog) its own short paragraph, with a blank line between paragraphs. Ask only if a user decision blocks progress or an irreversible action needs confirmation.",
    "",
    checkIn.summary,
  ];
  if (focus && focus.trim().length > 0) {
    lines.push("", `Focus area: ${focus.trim()}`);
  }
  return lines.join("\n");
};
