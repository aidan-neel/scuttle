import { formatGlobalAgentContext } from "./agentGlobalContext.ts";
import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentDelegation,
  type AgentMemory,
  type ProviderKind,
  resolveEffectiveModelTiers,
  type Thread,
  type TurnOrigin,
} from "@scuttle/contracts";
import {
  joinedChars,
  type SectionTokens,
  sectionTokensFromChars,
} from "../contextBudgetTelemetry.ts";
import { withLiveDelegations } from "../compactionSections.ts";
import { readPerformanceTrackingEnabled } from "../ModelPerformanceService.ts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import {
  readPendingModelStackNotice,
  readPendingThreadModelStackNotice,
} from "../modelStackChanges.ts";
import type { RepoContextSnapshot } from "../contextScan/snapshot.ts";
import { readSkillSettings } from "../skillSettings.ts";
import { hasCompletedTurnInEpoch, readThreadContextHash } from "../threadStore.ts";
import * as Autonomy from "./agentAutonomy.ts";
import { hasCaptain } from "../captain/captainStore.ts";
import { formatModelStack } from "./agentModelStackText.ts";
import { assembleAgentDelta, assembleThreadDelta, seenResults } from "./agentDelta.ts";
import { workKeyPrefix } from "./agentIssueStore.ts";
import { readScratchpad } from "./agentScratchpadStore.ts";
import { listMemories, readAgentByPrimaryThreadId } from "./agentStore.ts";
import { AGENT_ORCHESTRATION_GUIDELINES, MAX_INSTRUCTIONS_CHARS } from "./agentOrchestration.ts";
import { truncate } from "./agentText.ts";
import { captainTurnReminder, leadVoiceGuidelines, THREAD_VOICE_GUIDELINES } from "./agentVoice.ts";
import { readActiveDelegationByChildThread, readAgentIdForThread } from "./agentWorkStore.ts";
import type { PendingContextEffects } from "./turnContextEffects.ts";
import { formatMemoryLine, matchMemories } from "./memoryMatching.ts";
import { addRepoTokens, composeContextHash, planRepoDelivery } from "./repoDelivery.ts";
import { hashContext } from "./turnContextItems.ts";
import { policyLines } from "../modelStack/policyText.ts";
import { formatPreviousTurnInterruption } from "./previousTurnContext.ts";
import { formatSkillPreamble } from "./skillPreamble.ts";
import { planThreadStackDelivery, stackContextSections } from "./stackContext.ts";
import { assembleTurnNotes } from "./turnNotes.ts";
import { SEND_IMAGE_HINT } from "./workerBrief.ts";

const agentInstructions = (agent: Agent): string =>
  truncate(agent.instructionsMd, MAX_INSTRUCTIONS_CHARS);

const selectPinnedMemories = (db: Database, agentId: string): ReadonlyArray<AgentMemory> =>
  listMemories(db, agentId, 50)
    .filter((m) => m.pinned)
    .slice(0, 6);

const formatPinnedInvariants = (pinned: ReadonlyArray<AgentMemory>): string =>
  pinned.length > 0 ? pinned.map(formatMemoryLine).join("\n") : "(none yet)";

const PROVIDERS_WITH_SCUTTLE_TOOLS: ReadonlySet<ProviderKind> = new Set([
  "claude",
  "codex",
  "antigravity",
  "opencode",
  "muse",
]);

// Null moves pinned memories to the turn so the session system prompt stays byte-identical.
const buildStableContext = (input: {
  readonly db: Database;
  readonly agent: Agent;
  readonly apiBaseUrl: string;
  readonly pinned: ReadonlyArray<AgentMemory> | null;
  readonly includeRestBridge: boolean;
  readonly speaksThroughTools: boolean;
}): string => {
  const { db, agent, apiBaseUrl, pinned, includeRestBridge } = input;
  const skillsEnabled = readSkillSettings(db).enabled;
  const resolvedTiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId: agent.projectId,
    agentId: agent.id,
  });
  const agentBase = `${apiBaseUrl}/api/agents/${agent.id}`;
  const keyPrefix = workKeyPrefix(db, agent.projectId, agent.projectName);
  return [
    "<scuttle_agent_context>",
    `Agent: ${agent.name} (${agent.id})`,
    agent.kind === "orchestrator"
      ? "Scope: Orchestrator (all projects, agents, and linked machines)"
      : `Project: ${agent.projectName} (${agent.projectPath})`,
    ...(agent.purpose.trim().length > 0 ? [`Purpose: ${truncate(agent.purpose, 400)}`] : []),
    "",
    "Messaging & Link Rules (always apply unless explicitly changed by the user; they replace older rules about announcing work or message length):",
    leadVoiceGuidelines(input.speaksThroughTools),
    "",
    "Model Stack Orchestration:",
    AGENT_ORCHESTRATION_GUIDELINES,
    "",
    "Instructions (instructionsMd):",
    agentInstructions(agent),
    "",
    Autonomy.AGENT_AUTONOMY_GUIDELINES,
    "",
    "Model Stack (Head -> Project -> Global; nothing is set by default):",
    formatModelStack(agent, resolvedTiers),
    ...policyLines(db),
    ...(pinned === null ? [] : ["", "Pinned Invariants:", formatPinnedInvariants(pinned)]),
    ...(includeRestBridge
      ? [
          "",
          `Scuttle Agent REST Bridge (env: SCUTTLE_API_URL, SCUTTLE_AGENT_ID${skillsEnabled ? ", SCUTTLE_SKILLS_DIR" : ""}). Send -H "$SCUTTLE_API_AUTH":`,
          "- Prefer the Scuttle MCP tools for issues and memories: scuttle_issue_list, scuttle_issue_create, scuttle_issue_update (also comments and escalation: state needs_you, assignee user), scuttle_memory_list (with query to search), scuttle_memory_save, scuttle_memory_delete, and for your scratchpad: scuttle_scratchpad_read, scuttle_scratchpad_write. Tools not loaded up front run through scuttle_tool_call; get their input schemas from scuttle_tool_search. Use REST only without MCP.",
          `- Update agent profile (name, purpose, instructionsMd, modelStack): curl -sS -X PATCH "${agentBase}" -H "Content-Type: application/json" -d '{"purpose":"...","instructionsMd":"..."}'`,
          `- List providers and models: curl -sS "${apiBaseUrl}/api/providers"`,
          ...(skillsEnabled
            ? [`- List vendored /scuttle:* skills: curl -sS "${apiBaseUrl}/api/skills"`]
            : []),
          `- Scoped model tiers (prefer scuttle_model_stack_get / scuttle_model_stack_update; change only when the user asks): GET/PUT "${apiBaseUrl}/api/model-tiers"`,
          `- Delegate worker (role: coding|worker|exploration|verification|debugging|design|kernel|ml|hard|escalation|review or a configured custom key; panel and council need the scuttle_delegate_task MCP tool): curl -sS -X POST "${agentBase}/delegations" -H "Content-Type: application/json" -d '{"role":"medium","kind":"pr","title":"...","brief":"...","runtime":"worktree"}' (optional "providerId" and "model" pin the worker model; returns a "key" like ${keyPrefix}-42, shared with issues, and a "link" to put in your reply verbatim)`,
          `- Delegation status or follow-up (prefer the scuttle_task_status / scuttle_task_answer / scuttle_task_message MCP tools): GET "${apiBaseUrl}/api/delegations/<delegationId>" returns its status and resultSummary; POST "${apiBaseUrl}/api/delegations/<delegationId>/messages" with '{"message":"..."}' queues the message as a running worker's next turn, or reopens a settled or canceled worker (only when it holds uncommitted state or a live process). Don't poll: Scuttle starts a turn here as workers settle`,
          `- REST fallback for issues and memories (always send "actor":"agent" / "source":"agent"): GET/POST ${agentBase}/issues, PATCH/DELETE ${agentBase}/issues/<issueId>, POST ${agentBase}/issues/<issueId>/comments, GET ${agentBase}/issues/<issueId>/activities (comments and state history; <issueId> is the id, not the key), GET ${agentBase}/memories?q=<query>, scratchpad GET/PUT ${agentBase}/scratchpad with '{"content":"...","mode":"replace"}'`,
          `- Trigger check-in: POST "${agentBase}/checkins"`,
        ]
      : []),
    "</scuttle_agent_context>",
  ].join("\n");
};

export const buildAgentStableContext = (input: {
  readonly db: Database;
  readonly agent: Agent;
  readonly apiBaseUrl: string;
}): string =>
  buildStableContext({
    ...input,
    pinned: selectPinnedMemories(input.db, input.agent.id),
    includeRestBridge: true,
    speaksThroughTools: true,
  });

const formatPinnedContext = (pinned: ReadonlyArray<AgentMemory>): string =>
  [
    "<scuttle_pinned_invariants>",
    formatPinnedInvariants(pinned),
    "</scuttle_pinned_invariants>",
  ].join("\n");

const formatWorkerBrief = (delegation: AgentDelegation): string =>
  [
    `<scuttle_worker_brief delegationId="${delegation.id}">`,
    `Task (${delegation.kind}): ${delegation.title}`,
    "",
    "## Brief",
    delegation.brief,
    "</scuttle_worker_brief>",
  ].join("\n");

const formatChildDelegationContext = (
  delegation: AgentDelegation,
  perfTrackingEnabled: boolean,
): string =>
  [
    `<scuttle_delegation_context delegationId="${delegation.id}" parentThreadId="${delegation.parentThreadId}" role="${delegation.role}" kind="${delegation.kind}">`,
    Autonomy.WORKER_SCOPE,
    ...(delegation.maxBounces > 0
      ? [
          `Bounce-back to parent thread (budget ${delegation.maxBounces}): POST $SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/ask (poll GET $SCUTTLE_API_URL/api/delegations/$SCUTTLE_DELEGATION_ID/questions). Send -H "$SCUTTLE_API_AUTH" with both.`,
        ]
      : []),
    `Scuttle MCP tools (when available): scuttle_delegate_task, scuttle_task_status, scuttle_team_list, scuttle_peer_message, scuttle_findings, scuttle_issue_update, scuttle_memory_save, ${perfTrackingEnabled ? "scuttle_perf_query, " : ""}scuttle_viz_render, scuttle_send_image. Get the schema of any you don't see listed from scuttle_tool_search, then run it with scuttle_tool_call.`,
    SEND_IMAGE_HINT,
    "</scuttle_delegation_context>",
  ].join("\n");

const ifPresent = (section: string): ReadonlyArray<string> => (section.length > 0 ? [section] : []);

const THREAD_CONTEXT = [
  Autonomy.THREAD_AUTONOMY_CONTEXT,
  `<scuttle_reply_style>\n${THREAD_VOICE_GUIDELINES}\n</scuttle_reply_style>`,
];

const formatCheckoutContext = (thread: Thread): string =>
  [
    "<scuttle_checkout>",
    `Current branch: \`${thread.branch}\`, read from your checkout at ${thread.cwd} when this turn started.`,
    "It replaces any branch named in memories, notes, or earlier turns, which may be stale.",
    `To build workers on this checkout, pass branch "${thread.branch}" to scuttle_delegate_task. Without branch, they start from the project default branch.`,
    "</scuttle_checkout>",
  ].join("\n");

interface WrappedThreadPrompt {
  readonly prompt: string;
  readonly freshSessionPrompt?: string;
  /** Byte-identical on every turn of a session, so the provider's prefix cache survives. */
  readonly systemPromptAppend?: string;
  readonly agentId?: string;
  readonly agentKind?: Agent["kind"];
  /** The lead was told that only its message tools reach the user. */
  readonly speaksThroughTools?: boolean;
  readonly delegationId?: string;
  readonly pendingEffects: PendingContextEffects;
  /** What the turn's own sections weigh, whether or not this turn re-sends them. */
  readonly sectionTokens: SectionTokens;
}

const stackSeen = (
  notice: { readonly throughSeq: number } | null,
  target: { kind: "thread"; threadId: string } | { kind: "agent"; agentId: string },
) => (notice ? { modelStackSeen: { ...target, throughSeq: notice.throughSeq } } : {});

const packSections = (
  systemAppend: string,
  contextSections: ReadonlyArray<string>,
  freshContextSections: ReadonlyArray<string>,
  userPrompt: string,
  isResumedSession: boolean,
): Pick<WrappedThreadPrompt, "prompt" | "freshSessionPrompt" | "systemPromptAppend"> => ({
  prompt: [...contextSections, userPrompt].join("\n\n"),
  ...(isResumedSession && freshContextSections.length > 0
    ? { freshSessionPrompt: [...freshContextSections, userPrompt].join("\n\n") }
    : {}),
  ...(systemAppend.length > 0 ? { systemPromptAppend: systemAppend } : {}),
});

export const wrapPromptForThread = (input: {
  readonly workerContext?: (() => string) | undefined;
  readonly db: Database;
  readonly thread: Thread;
  readonly userPrompt: string;
  readonly apiBaseUrl: string;
  readonly skillsRoot?: string | undefined;
  readonly personalSkillsDir?: string | undefined;
  readonly agentSkillDirs?: ReadonlyArray<string> | undefined;
  readonly providerKind?: ProviderKind | undefined;
  readonly hasScuttleTools?: boolean | undefined;
  readonly userMessage?: string | undefined;
  /** What started the turn. Absent means the user did. */
  readonly origin?: TurnOrigin | undefined;
  readonly repoContextScan?: RepoContextSnapshot | undefined;
}): WrappedThreadPrompt => {
  const { db, thread, userPrompt, apiBaseUrl, skillsRoot, userMessage = "" } = input;
  const { repoContextScan } = input;
  const planNotice = thread.interactionMode === "plan" ? Autonomy.PLAN_MODE_TURN_NOTICE : "";
  const effectiveKind = input.providerKind ?? thread.modelSelection.providerKind;
  // Antigravity takes static instructions as a system prompt that it replaces on every resume.
  const useSystemAppend = effectiveKind === "antigravity";
  const agent = readAgentByPrimaryThreadId(db, thread.id);
  const resolvedTiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId: thread.projectId,
    ...(agent ? { agentId: agent.id } : {}),
  });
  const effectiveUserPrompt = formatSkillPreamble({
    db,
    skillsRoot,
    personalSkillsDir: input.personalSkillsDir,
    agentSkillDirs: input.agentSkillDirs,
    repoContextScan,
    prompt: userPrompt,
    resolvedTiers,
  });
  const skillPreambleChars = Math.max(0, effectiveUserPrompt.length - userPrompt.length);
  const hasCompletedTurn = hasCompletedTurnInEpoch(db, thread.id, thread.sessionEpoch ?? 0);
  const isResumedSession = Boolean(thread.providerSessionId);
  const isFreshProviderSession = !isResumedSession || !hasCompletedTurn;
  const storedHash = readThreadContextHash(db, thread.id);
  const repo = planRepoDelivery({
    snapshot: repoContextScan,
    providerKind: effectiveKind,
    storedHash,
    isFreshProviderSession,
  });
  const stackSections = stackContextSections({
    db,
    providerKind: effectiveKind,
    personalSkillsDir: input.personalSkillsDir,
  });
  const activeSummary = thread.activeSummary?.trim() ?? "";
  const handoff =
    activeSummary.length > 0
      ? Autonomy.formatSessionHandoff(withLiveDelegations(db, thread, activeSummary))
      : "";
  const interruption = isResumedSession
    ? formatPreviousTurnInterruption(db, thread.id, thread.sessionEpoch ?? 0)
    : "";

  const speaksThroughTools =
    input.hasScuttleTools === true && PROVIDERS_WITH_SCUTTLE_TOOLS.has(effectiveKind);
  const reminder = speaksThroughTools ? captainTurnReminder(input.origin, userPrompt) : "";
  const isCaptain = hasCaptain(db, thread.id);
  if (agent === null || !isCaptain) {
    const activeDelegation = readActiveDelegationByChildThread(db, thread.id);
    const agentId =
      activeDelegation?.agentId ?? (agent ? null : readAgentIdForThread(db, thread.id));
    const captain = isCaptain && !activeDelegation;
    const threadContext = captain ? [Autonomy.THREAD_AUTONOMY_CONTEXT] : THREAD_CONTEXT;
    const rules = captain
      ? [leadVoiceGuidelines(speaksThroughTools), AGENT_ORCHESTRATION_GUIDELINES, ...stackSections]
      : stackSections;
    const turnReminder = captain ? reminder : "";
    const threadDelta = assembleThreadDelta(db, thread.id);
    const notes = assembleTurnNotes(db, thread, []);
    const childContext = activeDelegation
      ? formatChildDelegationContext(activeDelegation, readPerformanceTrackingEnabled(db))
      : "";
    const turnChildContext = useSystemAppend ? "" : childContext;
    const intro = [...threadContext, ...ifPresent(turnChildContext), ...ifPresent(handoff)];
    const stackNotice = readPendingThreadModelStackNotice(db, thread);
    const stack = planThreadStackDelivery({
      sections: rules,
      repoHash: repo.hash,
      storedHash,
      isFreshProviderSession,
    });
    const ctxSections = [
      ...ifPresent(planNotice),
      ...(isFreshProviderSession ? intro : []),
      ...stack.sections,
      ...(stack.needsRepo ? [...repo.sections, ...repo.withdrawal] : []),
      ...(isFreshProviderSession ? notes.fresh : notes.resumed),
      ...ifPresent(threadDelta.header),
      ...ifPresent(stackNotice?.text ?? ""),
      ...ifPresent(interruption),
      ...ifPresent(turnReminder),
    ];
    const freshCtxSections = [
      ...ifPresent(planNotice),
      ...intro,
      ...ifPresent(activeDelegation ? formatWorkerBrief(activeDelegation) : ""),
      ...rules,
      ...repo.sections,
      ...notes.fresh,
      ...ifPresent(threadDelta.header),
      ...ifPresent(stackNotice?.text ?? ""),
      ...ifPresent(turnReminder),
    ];

    return {
      ...packSections(
        useSystemAppend ? childContext : "",
        ctxSections,
        freshCtxSections,
        effectiveUserPrompt,
        isResumedSession,
      ),
      ...(agentId ? { agentId } : {}),
      ...(captain ? { agentKind: "lead", speaksThroughTools } : {}),
      ...(activeDelegation ? { delegationId: activeDelegation.id } : {}),
      sectionTokens: addRepoTokens(
        sectionTokensFromChars({
          system: joinedChars([...threadContext, childContext, planNotice]),
          rules: joinedChars(rules),
          skills: skillPreambleChars,
          environment: joinedChars([
            handoff,
            stackNotice?.text ?? "",
            ...notes.fresh,
            threadDelta.header,
            interruption,
            turnReminder,
          ]),
        }),
        repo,
      ),
      pendingEffects: {
        ...(stack.nextHash === undefined ? {} : { contextHash: stack.nextHash }),
        results: seenResults(threadDelta.surfacedDelegations),
        memoryIds: [],
        shownItems: notes.shown,
        ...stackSeen(stackNotice, { kind: "thread", threadId: thread.id }),
      },
    };
  }

  const pinned = selectPinnedMemories(db, agent.id);
  const pinnedIds = pinned.map((memory) => memory.id);
  const stable = buildStableContext({
    db,
    agent,
    apiBaseUrl,
    pinned: useSystemAppend ? null : pinned,
    includeRestBridge: !useSystemAppend,
    speaksThroughTools,
  });
  const checkout = agent.kind === "orchestrator" ? "" : formatCheckoutContext(thread);
  const instructionsChars = agentInstructions(agent).length;
  const pinnedChars = formatPinnedInvariants(pinned).length;
  const stablePinnedChars = useSystemAppend ? 0 : pinnedChars;
  const globalContext = formatGlobalAgentContext(db, agent);
  const baseSections = [
    checkout,
    useSystemAppend ? formatPinnedContext(pinned) : stable,
    globalContext,
    ...stackSections,
  ].filter(Boolean);
  const profileSections = [...baseSections, ...repo.sections];
  const profileHash = composeContextHash(hashContext(baseSections.join("\n")), repo.hash);
  const needsFullContext = isFreshProviderSession || storedHash !== profileHash;
  const { workerContext } = input;
  const delta = assembleAgentDelta({
    db,
    agentId: agent.id,
    parentThreadId: thread.id,
    profileHash,
    workerContext,
  });
  const stackNotice = readPendingModelStackNotice(db, agent);
  const notes = assembleTurnNotes(
    db,
    thread,
    matchMemories(db, { agentId: agent.id, message: userMessage, excludedIds: pinnedIds }),
    readScratchpad(db, agent.id),
  );
  const ctxSections = [
    ...ifPresent(planNotice),
    ...(needsFullContext ? [...profileSections, ...repo.withdrawal] : []),
    ...(isFreshProviderSession ? ifPresent(handoff) : []),
    ...(isFreshProviderSession ? notes.fresh : notes.resumed),
    ...ifPresent(delta.header),
    ...ifPresent(stackNotice?.text ?? ""),
    ...ifPresent(interruption),
    ...ifPresent(reminder),
  ];
  const freshCtxSections = [
    ...ifPresent(planNotice),
    ...profileSections,
    ...ifPresent(handoff),
    ...notes.fresh,
    ...ifPresent(delta.header),
    ...ifPresent(stackNotice?.text ?? ""),
    ...ifPresent(reminder),
  ];

  return {
    ...packSections(
      useSystemAppend ? stable : "",
      ctxSections,
      freshCtxSections,
      effectiveUserPrompt,
      isResumedSession,
    ),
    agentId: agent.id,
    agentKind: agent.kind,
    speaksThroughTools,
    sectionTokens: addRepoTokens(
      sectionTokensFromChars({
        system: stable.length - instructionsChars - stablePinnedChars + planNotice.length,
        rules: instructionsChars + joinedChars(stackSections),
        skills: skillPreambleChars,
        environment:
          pinnedChars +
          joinedChars([
            ...ifPresent(checkout),
            handoff,
            ...notes.fresh,
            delta.header,
            stackNotice?.text ?? "",
            interruption,
            reminder,
          ]),
      }),
      repo,
    ),
    pendingEffects: {
      ...(needsFullContext ? { contextHash: profileHash } : {}),
      results: seenResults(delta.surfacedDelegations),
      memoryIds: [...(needsFullContext ? pinnedIds : []), ...notes.newMemoryIds],
      shownItems: notes.shown,
      ...stackSeen(stackNotice, { kind: "agent", agentId: agent.id }),
    },
  };
};
