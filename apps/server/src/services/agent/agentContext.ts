import { createHash } from "node:crypto";
import type { Database } from "bun:sqlite";
import {
  formatResolvedModelTiers,
  resolveEffectiveModelTiers,
  type Agent,
  type AgentDelegation,
  type AgentMemory,
  type AgentModelRole,
  type ProviderKind,
  type ResolvedModelTiers,
  type Thread,
} from "@scuttle/contracts";
import type * as EventBus from "../EventBus.ts";
import { readPerformanceTrackingEnabled } from "../ModelPerformanceService.ts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import {
  getCachedVendoredSkills,
  looksLikeSkillInvocation,
  matchSkillInvocation,
} from "../SkillService.ts";
import {
  hasCompletedTurnInEpoch,
  readThreadContextHash,
  updateThreadContextHash,
} from "../threadStore.ts";
import { workKeyPrefix } from "./agentIssueStore.ts";
import { formatPrLink } from "./agentLinks.ts";
import {
  listMemories,
  readAgentByPrimaryThreadId,
  recordMemoryAccess,
  searchMemories,
} from "./agentStore.ts";
import {
  formatDelegationMention,
  listDelegations,
  listDelegationsByParentThread,
  listIssuesAssignedToAgent,
  listRecentUserIssueActivities,
  listUnnotifiedSettledDelegations,
  listUnnotifiedSettledDelegationsByParentThread,
  markDelegationsParentNotified,
  readActiveDelegationByChildThread,
  readAgentIdForThread,
  readDelegationByDelegationId,
} from "./agentWorkStore.ts";

export const AGENT_VOICE_GUIDELINES = [
  "Stay conversational and proportional. Answer casual remarks, questions, and broad kickoffs ('okay I want to start using you to bootstrap X') from what you already know, with no tool calls or at most one quick check, and agree on what the user wants first. Until they give you a real task, don't audit the repo or change state: no purpose PATCH, memories, issues, PR checks, or workers.",
  "Delegate fast, then stop and yield. On a real task, don't explore in your own thread first: start one or more workers (worktree runtime) right away with the brief you have, tell the user in a sentence what's running with each `link` (`[SCUT-N](scuttle-thread://...)`), and end your turn. Never poll or wait for workers; Scuttle wakes you automatically when they all finish or when one asks a question.",
  "Your reply is one final, permanent message, never an in-progress thinking trace. Make the tool calls the request needs first, then write the reply.",
  "Never narrate play-by-play ('Next I'll register it...', 'Delegating now...'). Report what happened, what's running, and what needs a decision.",
  "The one exception: if the harness itself asks for a status line during a long tool call, answer with a single short line and carry on.",
  "Talk like a sharp teammate texting results, never an essay, checklist dump, or assistant boilerplate. Simple replies take 1-3 plain sentences.",
  "Lead with the real state or outcome in the first sentence. Skip greetings, cheerleading, throat-clearing, repeating the request, and sign-offs.",
  "Keep sentences short, plain, and direct. Use contractions naturally ('I'd', 'It'll', 'didn't').",
  "Use compact bold lead-ins ('Waiting on you:', 'Backlog:', 'Blocked:') and tight numbered items only for distinct decisions or items.",
  "Link subagents inline with the `link` their tool returned, verbatim (`[SCUT-42](scuttle-thread://<childThreadId>)`). Link PRs inline as `[#123](https://...)`, never as bare URLs or a recap. Link issues with the `link` the issue tools return (`[SCUT-3](scuttle-issue://<issueId>)`), never hand-built.",
  "Call worktrees, branches, agents, subagents, and repos by their real name, linked when you have a link. Never put relative disk paths (`../scuttle-wt-purpose`), raw delegation IDs, or opaque counts in prose.",
  "Skip verbose test or lint logs unless something failed. When a decision is needed, give your call ('I'd go with X. Say the word and I'll start.') and note anything you left untouched.",
  "No emojis, no filler, no fluff.",
].join("\n- ");

const ROLES: ReadonlyArray<AgentModelRole> = [
  "nano",
  "small",
  "medium",
  "large",
  "xlarge",
  "max",
  "design",
  "agent",
  "workhorse",
  "review",
  "fast",
];

const truncate = (text: string, maxChars: number): string =>
  text.length <= maxChars ? text : `${text.slice(0, maxChars - 3)}...`;

const formatModelStack = (agent: Agent, resolvedTiers: ResolvedModelTiers): string => {
  const tierBlock = formatResolvedModelTiers(resolvedTiers);
  const legacyLines = ROLES.map((role) => {
    const sel = agent.modelStack[role];
    return sel
      ? `- ${role}: ${sel.providerKind}/${sel.model}${sel.effort ? ` (${sel.effort})` : ""}`
      : null;
  }).filter((line): line is string => line !== null);
  return legacyLines.length === 0
    ? tierBlock
    : `${tierBlock}\nAgent role overrides:\n${legacyLines.join("\n")}`;
};

const formatSkillPreamble = (input: {
  readonly skillsRoot: string;
  readonly prompt: string;
  readonly resolvedTiers: ResolvedModelTiers;
}): string => {
  if (!looksLikeSkillInvocation(input.prompt)) return input.prompt;
  const invocation = matchSkillInvocation(getCachedVendoredSkills(input.skillsRoot), input.prompt);
  if (invocation === null) return input.prompt;
  const { skill, remainder } = invocation;
  const header = [
    `<scuttle_skill command="${skill.command}" name="${skill.name}" path="${skill.path}" root="${input.skillsRoot}">`,
    `Read and follow the skill instructions at \`${skill.path}\`.`,
    `Vendored sibling skills live at \`${input.skillsRoot}/skills/<name>/SKILL.md\`, subagent definitions at \`${input.skillsRoot}/agents/\`, and standards at \`${input.skillsRoot}/AGENTS.md\`.`,
    "",
    "Effective Scuttle model stack (Agent -> Project -> Global):",
    formatResolvedModelTiers(input.resolvedTiers),
    "</scuttle_skill>",
  ].join("\n");
  return remainder.length > 0 ? `${header}\n\n${remainder}` : header;
};

const selectPinnedMemories = (db: Database, agentId: string): ReadonlyArray<AgentMemory> =>
  listMemories(db, agentId, 50)
    .filter((m) => m.pinned)
    .slice(0, 6);

const formatMemoryLines = (memories: ReadonlyArray<AgentMemory>): string =>
  memories.length > 0
    ? memories
        .map(
          (m) =>
            `- [${m.category}${m.pinned ? ", pinned" : ""}] (${m.id}) ${m.title}: ${truncate(m.content, 240)}`,
        )
        .join("\n")
    : "(none yet)";

const buildStableContextWithIds = (input: {
  readonly db: Database;
  readonly agent: Agent;
  readonly apiBaseUrl: string;
  readonly includeRestBridge?: boolean;
}): { readonly text: string; readonly memoryIds: ReadonlyArray<string> } => {
  const { db, agent, apiBaseUrl, includeRestBridge = true } = input;
  const pinnedMemories = selectPinnedMemories(db, agent.id);
  const resolvedTiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId: agent.projectId,
    agentId: agent.id,
  });
  const agentBase = `${apiBaseUrl}/api/agents/${agent.id}`;
  const keyPrefix = workKeyPrefix(db, agent.projectId, agent.projectName);
  const text = [
    "<scuttle_agent_context>",
    `Agent: ${agent.name} (${agent.id})`,
    `Project: ${agent.projectName} (${agent.projectPath})`,
    ...(agent.purpose.trim().length > 0 ? [`Purpose: ${truncate(agent.purpose, 400)}`] : []),
    "",
    "Messaging & Link Rules (always apply unless explicitly changed by the user):",
    `- ${AGENT_VOICE_GUIDELINES}`,
    "",
    "Instructions (instructionsMd):",
    truncate(agent.instructionsMd, 6000),
    "",
    "Model Stack (Agent -> Project -> Global):",
    formatModelStack(agent, resolvedTiers),
    "",
    "Pinned Invariants:",
    formatMemoryLines(pinnedMemories),
    ...(includeRestBridge
      ? [
          "",
          "Scuttle Agent REST Bridge (also exported as SCUTTLE_API_URL, SCUTTLE_AGENT_ID, SCUTTLE_SKILLS_DIR):",
          "- Prefer the Scuttle MCP tools for issues and memories: scuttle_issue_list, scuttle_issue_create, scuttle_issue_update (also comments and escalation: state needs_you, assignee user), scuttle_memory_list (with query to search), scuttle_memory_save, scuttle_memory_delete. Use REST only when MCP is unavailable.",
          `- Update agent profile (name, purpose, instructionsMd, modelStack): curl -sS -X PATCH "${agentBase}" -H "Content-Type: application/json" -d '{"purpose":"...","instructionsMd":"..."}'`,
          `- List available providers and models: curl -sS "${apiBaseUrl}/api/providers"`,
          `- List vendored /scuttle:* skills: curl -sS "${apiBaseUrl}/api/skills"`,
          `- Read or update scoped model tiers (global/project/agent): GET/PUT "${apiBaseUrl}/api/model-tiers"`,
          `- Delegate worker (role: nano|small|medium|large|xlarge|max|design|workhorse|review|fast): curl -sS -X POST "${agentBase}/delegations" -H "Content-Type: application/json" -d '{"role":"medium","kind":"pr","title":"...","brief":"...","runtime":"worktree"}' (returns a short "key" like ${keyPrefix}-42, shared with issue keys, and a ready "link"; put the "link" in your reply verbatim)`,
          `- Delegation status or follow-up (prefer the scuttle_task_status / scuttle_task_answer / scuttle_task_message MCP tools): GET "${apiBaseUrl}/api/delegations/<delegationId>" returns id, key, status, title, childThreadId, modelSelection, resultSummary; POST "${apiBaseUrl}/api/delegations/<delegationId>/messages" with '{"message":"..."}' reopens a settled worker with more work. Don't poll: Scuttle starts a turn here once every worker has settled`,
          `- REST fallback for issues and memories (always send "actor":"agent" / "source":"agent"): GET/POST ${agentBase}/issues, PATCH/DELETE ${agentBase}/issues/<issueId>, POST ${agentBase}/issues/<issueId>/comments, GET ${agentBase}/issues/<issueId>/activities (comments and state history; <issueId> is the id, not the key), GET ${agentBase}/memories?q=<query>`,
          `- Trigger check-in: POST "${agentBase}/checkins"`,
        ]
      : []),
    "</scuttle_agent_context>",
  ].join("\n");
  return { text, memoryIds: pinnedMemories.map((m) => m.id) };
};

export const buildAgentStableContext = (input: {
  readonly db: Database;
  readonly agent: Agent;
  readonly apiBaseUrl: string;
}): string => buildStableContextWithIds(input).text;

export const computeAgentContextHash = (stableBlock: string): string =>
  createHash("sha256").update(stableBlock).digest("hex").slice(0, 16);

const formatSettledDelegation = (d: AgentDelegation): string =>
  `- [${d.status}] ${formatDelegationMention(d)} (delegation ${d.id})${d.prUrl ? ` PR ${formatPrLink(d.prUrl)}` : ""}${d.resultSummary ? ` — ${truncate(d.resultSummary, 240)}` : ""}`;

const assembleAgentDelta = (input: {
  readonly db: Database;
  readonly agentId: string;
  readonly profileHash: string;
}): { readonly header: string; readonly surfacedDelegations: ReadonlyArray<AgentDelegation> } => {
  const { db, agentId, profileHash } = input;
  const unnotified = listUnnotifiedSettledDelegations(db, agentId);
  const runningCount = listDelegations(db, agentId, 100).filter(
    (d) => d.status === "running" || d.status === "waiting_parent",
  ).length;
  const openIssues = listIssuesAssignedToAgent(db, agentId).filter(
    (i) => i.state !== "done" && i.state !== "canceled",
  );
  const assignedToMe = openIssues.filter(
    (i) => i.assignee.kind === "agent" && i.assignee.agentId === agentId,
  );
  const needsYouIssues = openIssues.filter((i) => i.state === "needs_you");
  const recentUserUpdates = listRecentUserIssueActivities(db, agentId, 4);
  if (unnotified.length === 0 && runningCount === 0 && openIssues.length === 0)
    return { header: "", surfacedDelegations: [] };
  const lines: string[] = [`<scuttle_agent_delta profileHash="${profileHash}">`];
  if (unnotified.length > 0) {
    lines.push("Newly settled delegations:");
    for (const d of unnotified) lines.push(formatSettledDelegation(d));
  }
  lines.push(`Running delegations: ${runningCount}`, `Open issues: ${openIssues.length}`);
  if (assignedToMe.length > 0) {
    lines.push("Issues assigned to you:");
    for (const issue of assignedToMe.slice(0, 6))
      lines.push(
        `- ${issue.key} [${issue.state}, ${issue.priority}] (${issue.id}): ${truncate(issue.title, 120)}`,
      );
  }
  if (needsYouIssues.length > 0) {
    lines.push("Issues waiting on user (needs_you):");
    for (const issue of needsYouIssues.slice(0, 4))
      lines.push(`- ${issue.key} (${issue.id}): ${truncate(issue.title, 120)}`);
  }
  if (recentUserUpdates.length > 0) {
    lines.push("Recent user issue updates:");
    for (const item of recentUserUpdates)
      lines.push(
        `- ${item.issueKey} (${item.activity.kind}): ${truncate(item.activity.body, 140)}`,
      );
  }
  lines.push("</scuttle_agent_delta>");
  return { header: lines.join("\n"), surfacedDelegations: unnotified };
};

const assembleThreadDelta = (
  db: Database,
  threadId: string,
): { readonly header: string; readonly surfacedDelegations: ReadonlyArray<AgentDelegation> } => {
  const unnotified = listUnnotifiedSettledDelegationsByParentThread(db, threadId);
  const runningCount = listDelegationsByParentThread(db, threadId, 100).filter(
    (d) => d.status === "running" || d.status === "waiting_parent",
  ).length;
  if (unnotified.length === 0 && runningCount === 0) return { header: "", surfacedDelegations: [] };
  const lines: string[] = [`<scuttle_thread_delta threadId="${threadId}">`];
  if (unnotified.length > 0) {
    lines.push("Newly settled child delegations:");
    for (const d of unnotified) lines.push(formatSettledDelegation(d));
  }
  lines.push(`Active child delegations: ${runningCount}`, "</scuttle_thread_delta>");
  return { header: lines.join("\n"), surfacedDelegations: unnotified };
};

const formatChildDelegationContext = (
  delegation: AgentDelegation,
  perfTrackingEnabled: boolean,
): string =>
  [
    `<scuttle_delegation_context delegationId="${delegation.id}" parentThreadId="${delegation.parentThreadId}" role="${delegation.role}" kind="${delegation.kind}">`,
    ...(delegation.maxBounces > 0
      ? [
          `Bounce-back to parent thread (budget ${delegation.maxBounces}): POST $SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/ask (poll GET $SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/questions).`,
        ]
      : []),
    perfTrackingEnabled
      ? "Scuttle MCP tools (when available): scuttle_delegate_task, scuttle_task_status, scuttle_issue_update, scuttle_memory_save, scuttle_perf_query, scuttle_viz_render."
      : "Scuttle MCP tools (when available): scuttle_delegate_task, scuttle_task_status, scuttle_issue_update, scuttle_memory_save, scuttle_viz_render.",
    "</scuttle_delegation_context>",
  ].join("\n");

export const buildAgentDeltaHeader = (input: {
  readonly db: Database;
  readonly agentId: string;
  readonly profileHash: string;
}): string => assembleAgentDelta(input).header;

export const buildAgentContextBlock = (input: {
  readonly db: Database;
  readonly agent: Agent;
  readonly userPrompt: string;
  readonly apiBaseUrl: string;
}): string => {
  const { db, agent, userPrompt, apiBaseUrl } = input;
  const { text: stable, memoryIds: pinnedIds } = buildStableContextWithIds({
    db,
    agent,
    apiBaseUrl,
  });
  const profileHash = computeAgentContextHash(stable);
  const matched =
    userPrompt.trim().length > 0
      ? searchMemories(db, agent.id, userPrompt, 4, { excludePinned: true })
      : [];
  const accessedIds = [...pinnedIds, ...matched.map((m) => m.id)];
  if (accessedIds.length > 0) recordMemoryAccess(db, accessedIds, new Date().toISOString());
  const parts = [stable];
  if (matched.length > 0) parts.push(`Query-matched memories:\n${formatMemoryLines(matched)}`);
  const deltaHeader = buildAgentDeltaHeader({ db, agentId: agent.id, profileHash });
  if (deltaHeader.length > 0) parts.push(deltaHeader);
  return parts.join("\n\n");
};

export const formatSessionHandoff = (activeSummary: string): string =>
  `<scuttle_session_handoff>\n${activeSummary}\n</scuttle_session_handoff>`;

export interface WrappedThreadPrompt {
  readonly prompt: string;
  readonly freshSessionPrompt?: string;
  readonly systemPromptAppend?: string;
  readonly freshSystemPromptAppend?: string;
  readonly agentId?: string;
  readonly delegationId?: string;
  readonly pendingContextHash?: string;
  readonly pendingNotifiedDelegationIds: ReadonlyArray<string>;
  readonly pendingAccessedMemoryIds: ReadonlyArray<string>;
}

const packSections = (
  useSystemAppend: boolean,
  contextSections: ReadonlyArray<string>,
  freshContextSections: ReadonlyArray<string>,
  userPrompt: string,
  isResumedSession: boolean,
): Pick<
  WrappedThreadPrompt,
  "prompt" | "freshSessionPrompt" | "systemPromptAppend" | "freshSystemPromptAppend"
> => {
  if (useSystemAppend) {
    const append = contextSections.join("\n\n");
    const freshAppend = isResumedSession ? freshContextSections.join("\n\n") : "";
    return {
      prompt: userPrompt,
      ...(append.length > 0 ? { systemPromptAppend: append } : {}),
      ...(freshAppend.length > 0 ? { freshSystemPromptAppend: freshAppend } : {}),
    };
  }
  return {
    prompt: [...contextSections, userPrompt].join("\n\n"),
    ...(isResumedSession && freshContextSections.length > 0
      ? { freshSessionPrompt: [...freshContextSections, userPrompt].join("\n\n") }
      : {}),
  };
};

export const wrapPromptForThread = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly userPrompt: string;
  readonly apiBaseUrl: string;
  readonly skillsRoot?: string | undefined;
  readonly providerKind?: ProviderKind | undefined;
}): WrappedThreadPrompt => {
  const { db, thread, userPrompt, apiBaseUrl, skillsRoot } = input;
  const effectiveKind = input.providerKind ?? thread.modelSelection.providerKind;
  const useSystemAppend = effectiveKind === "antigravity";
  const agent = readAgentByPrimaryThreadId(db, thread.id);
  const resolvedTiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId: thread.projectId,
    ...(agent ? { agentId: agent.id } : {}),
  });
  const effectiveUserPrompt = skillsRoot
    ? formatSkillPreamble({ skillsRoot, prompt: userPrompt, resolvedTiers })
    : userPrompt;
  const hasCompletedTurn = hasCompletedTurnInEpoch(db, thread.id, thread.sessionEpoch ?? 0);
  const isResumedSession = Boolean(thread.providerSessionId);
  const isFreshProviderSession = !isResumedSession || !hasCompletedTurn;
  const activeSummary = thread.activeSummary?.trim() ?? "";
  const handoff = activeSummary.length > 0 ? formatSessionHandoff(activeSummary) : "";

  if (agent === null) {
    const activeDelegation = readActiveDelegationByChildThread(db, thread.id);
    const agentId = activeDelegation?.agentId ?? readAgentIdForThread(db, thread.id) ?? undefined;
    const threadDelta = assembleThreadDelta(db, thread.id);
    const childContext = activeDelegation
      ? formatChildDelegationContext(activeDelegation, readPerformanceTrackingEnabled(db))
      : "";
    const ctxSections = [
      ...(isFreshProviderSession && childContext.length > 0 ? [childContext] : []),
      ...(isFreshProviderSession && handoff.length > 0 ? [handoff] : []),
      ...(threadDelta.header.length > 0 ? [threadDelta.header] : []),
    ];
    const freshCtxSections = [
      ...(childContext.length > 0 ? [childContext] : []),
      ...(handoff.length > 0 ? [handoff] : []),
      ...(threadDelta.header.length > 0 ? [threadDelta.header] : []),
    ];
    return {
      ...packSections(
        useSystemAppend,
        ctxSections,
        freshCtxSections,
        effectiveUserPrompt,
        isResumedSession,
      ),
      ...(agentId ? { agentId } : {}),
      ...(activeDelegation ? { delegationId: activeDelegation.id } : {}),
      pendingNotifiedDelegationIds: threadDelta.surfacedDelegations.map((d) => d.id),
      pendingAccessedMemoryIds: [],
    };
  }

  const { text: stable, memoryIds: pinnedIds } = buildStableContextWithIds({
    db,
    agent,
    apiBaseUrl,
    includeRestBridge: !useSystemAppend,
  });
  const profileHash = computeAgentContextHash(stable);
  const needsFullContext =
    isFreshProviderSession || readThreadContextHash(db, thread.id) !== profileHash;
  const delta = assembleAgentDelta({ db, agentId: agent.id, profileHash });
  const ctxSections = [
    ...(needsFullContext
      ? [stable, ...(isFreshProviderSession && handoff.length > 0 ? [handoff] : [])]
      : []),
    ...(delta.header.length > 0 ? [delta.header] : []),
  ];
  const freshCtxSections = [
    stable,
    ...(handoff.length > 0 ? [handoff] : []),
    ...(delta.header.length > 0 ? [delta.header] : []),
  ];
  return {
    ...packSections(
      useSystemAppend,
      ctxSections,
      freshCtxSections,
      effectiveUserPrompt,
      isResumedSession,
    ),
    agentId: agent.id,
    ...(needsFullContext ? { pendingContextHash: profileHash } : {}),
    pendingNotifiedDelegationIds: delta.surfacedDelegations.map((d) => d.id),
    pendingAccessedMemoryIds: needsFullContext ? pinnedIds : [],
  };
};

export const commitTurnContextEffects = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly threadId: string;
  readonly sessionEpoch: number;
  readonly completedAt: string;
  readonly turnStartedAt: string;
  readonly pendingContextHash?: string;
  readonly pendingNotifiedDelegationIds?: ReadonlyArray<string>;
  readonly pendingAccessedMemoryIds?: ReadonlyArray<string>;
}): void => {
  const {
    db,
    eventBus,
    threadId,
    sessionEpoch,
    completedAt,
    turnStartedAt,
    pendingContextHash,
    pendingNotifiedDelegationIds,
    pendingAccessedMemoryIds,
  } = input;
  if (pendingContextHash !== undefined)
    updateThreadContextHash(db, threadId, pendingContextHash, sessionEpoch);
  if (pendingAccessedMemoryIds && pendingAccessedMemoryIds.length > 0)
    recordMemoryAccess(db, pendingAccessedMemoryIds, completedAt);
  if (pendingNotifiedDelegationIds && pendingNotifiedDelegationIds.length > 0) {
    markDelegationsParentNotified(db, pendingNotifiedDelegationIds, completedAt, turnStartedAt);
    for (const id of pendingNotifiedDelegationIds) {
      const delegation = readDelegationByDelegationId(db, id);
      if (delegation) eventBus.publishSync({ kind: "agent.delegation.upserted", delegation });
    }
  }
};
