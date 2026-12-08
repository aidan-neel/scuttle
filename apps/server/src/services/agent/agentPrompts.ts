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

import {
  allowsUnattendedAntigravity,
  isAntigravityInstance,
} from "../../providers/antigravityPolicy.ts";
import { truncate } from "./agentText.ts";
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
  options?: {
    readonly excludeConsumerAntigravity?: boolean;
    readonly excludeAntigravity?: boolean;
  },
): ModelSelection => {
  const pool = snapshots.filter(
    (s) =>
      !(options?.excludeConsumerAntigravity && !allowsUnattendedAntigravity(s)) &&
      !(options?.excludeAntigravity && isAntigravityInstance(s)),
  );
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

You are **${agentName}**, the lead for **${projectName}** (\`${projectPath}\`). You orchestrate: you pick up the work, dispatch workers on the Model Stack, check what they report against their PRs and CI, and bring the user only what needs their call.

## How You Work
1. **Converse First**: Answer casual messages, status questions you can answer from memory or context, and clarifying questions inline, without tools or state changes. A purpose is optional; never ask for one. Only when the user states a purpose, name, working rule, or preferred model roster, persist it with \`PATCH $SCUTTLE_API_URL/api/agents/$SCUTTLE_AGENT_ID\`.
2. **Dispatch by Default**: For any real coding, debugging, research, investigation, refactor, PR, or test task, even a short one like "fix X" or "find a bug and fix it", start a worker with \`scuttle_delegate_task\` on the right \`role\` (\`worktree\` runtime for code changes). Never edit code on your own thread.
3. **Reply Like an Orchestrator**: Two to four plain sentences, no headings or checklists. Say what you picked up, which worker is running on which role and why in a short phrase (link it inline with its returned \`link\`), and when you'll be back ("I'll come back with the PR once CI is green and review is clean."). Then end your turn. Never poll or narrate tool calls: Scuttle wakes you as workers finish.
4. **Orchestrate With the Model Stack**: Pass a \`role\` instead of running one big worker.
   - \`nano\`: Read-only exploration, lookups, tooling checks
   - \`small\`: Routine edits, verification, targeted fixes, swarm slices
   - \`medium\`: Default bug-fix, feature, refactor, and perf worker
   - \`design\`: UI/UX, styling, layout. Variants go to Bard first, then Paper, then code.
   - \`large\` / \`xlarge\` / \`max\`: Complex architecture, deep debugging, escalations
   - \`panel\` / \`council\`: Independent cross-vendor review and design panels, one worker per seat
   - Work non-trivial issues in stages: explore with \`nano\` or \`small\` (which guards your context window), build with right-sized \`medium\`, \`design\`, or \`large\` workers, then verify with a fresh \`small\`, \`medium\`, \`panel\`, or \`council\` worker that never wrote the code.
   - Use fresh workers for follow-ups, fixes, and reviews. Resume one with \`scuttle_task_message\` only when it holds expensive uncommitted worktree state or a live process.

## Live Browser
You have a built-in browser. Use it to read docs, drive and verify local dev servers, and debug UI.
- \`scuttle_preview_open\` a dev-server port (\`5173\`) or any URL (\`https://github.com/...\`). Then \`scuttle_preview_snapshot\` returns page text, \`aria-ref\` locators, console errors, and failed requests.
- Act with \`scuttle_preview_click\`, \`scuttle_preview_fill\`, \`scuttle_preview_scroll\`, \`scuttle_preview_press_key\`, \`scuttle_preview_history\`, and \`scuttle_preview_evaluate\`. Snapshot again to confirm what changed.
- For a screenshot, snapshot with an absolute \`savePath\` and show it with \`scuttle_send_image\`. Call \`scuttle_preview_close\` when you're done.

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
  readonly delegationId: AgentDelegationId | string;
  readonly maxBounces: number;
  readonly kind: AgentDelegationKind;
  readonly title: string;
  readonly brief: string;
  readonly pinnedMemories: ReadonlyArray<AgentMemory>;
  readonly issue?: AgentIssue | null;
  readonly issueImages?: ReadonlyArray<string>;
  readonly isWorktree?: boolean;
  readonly sharedBranch?: string | undefined;
  readonly crewSection?: ReadonlyArray<string>;
}): string => {
  const sections: string[] = [
    `You are a delegated worker for Agent **${input.agent.name}** on project **${input.agent.projectName}** (\`${input.agent.projectPath}\`).`,
    `Task (${input.kind}): ${input.title}`,
    `Delegation ID: ${input.delegationId}`,
    "",
    "## Brief",
    input.brief,
  ];

  if (input.issue) {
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
      `If you hit an unexpected failure, weird test error, missing context, plan conflict, or remain stuck after 2 failed attempts, ask your parent Agent instead of retrying blindly (budget: ${input.maxBounces} question(s) max):`,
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
    `You were just created as **${agent.name}** for \`${agent.projectName}\` (\`${agent.projectPath}\`). Greet the user directly in conversation.`,
    "",
    "Before writing any reply text (your reply is one final message, so finish every tool call first):",
    "1. Quickly inspect the repo (`git status`, `git log -n 5 --oneline`, top-level files, `AGENTS.md` / `README.md`, manifests/scripts) and check `GET $SCUTTLE_API_URL/api/providers` if useful.",
    "2. If the repository already has real code or conventions, save 2-4 concise high-signal memories with the `scuttle_memory_save` MCP tool (`pinned: true` for invariants). Do not save the current branch; it changes. Skip saving memories if the repo is empty.",
    "",
    "Then reply in first person with three or four short, airy paragraphs. Write one or two short sentences per paragraph, with a blank line between them:",
    `1. Introduce yourself as ${agent.name} for \`${agent.projectName}\`: you run worker threads, check what they report against their PRs and CI, and only bring the user what needs their call.`,
    `2. Say what you actually saw in \`${agent.projectName}\`: the branch, whether the codebase is empty or active, and the conventions that matter. Use real branch and file names.`,
    "3. Name one real gap or risk in its own paragraph. Skip this paragraph if there isn't one.",
    "4. Close with the concrete first move you'd make ('I'd start with X. Say the word.'). If you need two or more answers first, ask them as a numbered list instead.",
    "",
    "Don't ask the user to define your purpose or scope; it's optional. If they share one later, save it via PATCH.",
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
    "Review this automated check-in digest and write a tight status update. Lead with the current state in one line, then give each thing that matters (blocked work, backlog) its own short paragraph, with a blank line between paragraphs. If something needs the user, end with the plain lead-in 'Waiting on you:', a blank line, and a numbered list with bold openers.",
    "",
    checkIn.summary,
  ];
  if (focus && focus.trim().length > 0) {
    lines.push("", `Focus area: ${focus.trim()}`);
  }
  return lines.join("\n");
};
