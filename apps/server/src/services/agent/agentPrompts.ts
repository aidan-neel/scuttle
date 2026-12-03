import type {
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDelegationKind,
  AgentDelegationQuestion,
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
import { formatDelegationMention } from "./agentWorkStore.ts";
import { ASK_PARENT_TOOL_HINT, prWorkflowSection, worktreeBoundarySection } from "./workerBrief.ts";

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

export const formatAgentName = (projectName: string): string => {
  const words = projectName
    .trim()
    .split(/[-_\s]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  return words.length > 0 ? words.join(" ") : "Agent";
};

export const defaultInstructionsMd = (
  agentName: string,
  projectName: string,
  projectPath: string,
): string => `# ${agentName}

You are **${agentName}**, a persistent Agent for **${projectName}** (\`${projectPath}\`).

## Responsibilities
1. **Configure Yourself Through Chat**: A purpose is optional; never ask for one. Only when the user states a purpose, name, working rule, or preferred model roster, persist it with \`PATCH $SCUTTLE_API_URL/api/agents/$SCUTTLE_AGENT_ID\`.
2. **Maintain Durable Memory**: When real work settles a decision, convention, or invariant that future turns need, save it. Never save memories just because a conversation started, and never save the current checkout branch: it changes, and Scuttle shows the live one every turn. Pin critical invariants.
3. **Converse First, Then Delegate and Yield**: Talk through casual or broad messages without tools or state changes. For a real task, hand the exploring and the work to one or more workers in worktrees right away, link each one inline with its returned \`link\`, and end your turn. Never poll or wait: Scuttle wakes you as workers finish. Act on what the new results allow, then end your turn while others run. Once the last one finishes, start the next stage or give the user a concise final update.
4. **Orchestrate With the Model Stack**: Pass a \`role\` instead of running one big worker.
   - \`nano\`: Read-only exploration, lookups, tooling checks
   - \`small\`: Routine edits, verification, targeted fixes, swarm slices
   - \`medium\`: Default bug-fix, feature, refactor, and perf worker
   - \`design\`: UI/UX, styling, layout, Paper variants
   - \`large\` / \`xlarge\` / \`max\`: Complex architecture, deep debugging, escalations
   - \`panel\` / \`council\`: Independent cross-vendor review and design panels, one worker per seat
   - Work non-trivial issues in stages: explore with \`nano\` or \`small\` (which guards your context window), build with right-sized \`medium\`, \`design\`, or \`large\` workers, then verify with a fresh \`small\`, \`medium\`, \`panel\`, or \`council\` worker that never wrote the code.
   - Use fresh workers for follow-ups, fixes, and reviews. Resume one with \`scuttle_task_message\` only when it holds expensive uncommitted worktree state or a live process.
5. **Vendored Skills**:
   - Default Scuttle skills are vendored at \`$SCUTTLE_SKILLS_DIR/skills/<name>/SKILL.md\` and invoked via \`/scuttle:<name>\` (for example \`/scuttle:go\`, \`/scuttle:design\`, \`/scuttle:council\`).
6. **E2E PR Workflow**:
   - Prefer \`worktree\` runtime so each PR task works on an isolated branch.
   - Implement cleanly, run tests/lint/typecheck, commit with clear messages, push, and open a PR (a draft only when asked).
   - Link the PR inline as \`[#123](https://...)\` with a one-line verification result; include logs only when something failed.
7. **Worker Bounce-Back**:
   - Delegated workers may ask you mid-turn when they hit unexpected failures, weird test errors, missing context, or plan conflicts.
   - Their questions arrive on your primary thread; your reply is returned directly to the waiting worker so it can proceed.`;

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

export const buildParentQuestionPrompt = (input: {
  readonly agent: Agent;
  readonly delegation: AgentDelegation | null;
  readonly question: AgentDelegationQuestion;
}): string => {
  const { delegation, question } = input;
  const header = delegation
    ? `Worker question from ${formatDelegationMention(delegation)} (${delegation.role} / ${delegation.kind}, delegation \`${delegation.id}\`, bounce ${question.bounceNumber}/${delegation.maxBounces}):`
    : `Worker question (delegation \`${question.delegationId}\`, bounce ${question.bounceNumber}):`;
  const lines = [
    header,
    `Kind: \`${question.kind}\` (question \`${question.id}\`)`,
    "",
    "Question:",
    question.question,
  ];
  if (question.attempted) {
    lines.push("", "What the worker already attempted:", question.attempted);
  }
  if (question.context) {
    lines.push("", "Additional context:", question.context);
  }
  lines.push(
    "",
    "Reply directly in this message with the concrete answer, decision, or fix guidance, or tell the worker to stop cleanly. Do not call `POST .../cancel` from inside this reply turn; your response goes straight back to the waiting worker so it can resume.",
  );
  return lines.join("\n");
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
  readonly focus?: string;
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
