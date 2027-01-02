import { formatGlobalAgentContext } from "./agentGlobalContext.ts";
import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentDelegation,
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
import { hasCompletedTurnInEpoch, readThreadContextHash } from "../threadStore.ts";
import * as Autonomy from "./agentAutonomy.ts";
import { hasCaptain } from "../captain/captainStore.ts";
import { assembleAgentDelta, assembleThreadDelta, seenResults } from "./agentDelta.ts";
import { readScratchpad } from "./agentScratchpadStore.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import { AGENT_ORCHESTRATION_GUIDELINES } from "./agentOrchestration.ts";
import { captainTurnReminder, leadVoiceGuidelines, THREAD_VOICE_GUIDELINES } from "./agentVoice.ts";
import { readActiveDelegationByChildThread, readAgentIdForThread } from "./agentWorkStore.ts";
import type { PendingContextEffects } from "./turnContextEffects.ts";
import { matchMemories } from "./memoryMatching.ts";
import { addRepoTokens, planRepoDelivery } from "./repoDelivery.ts";
import { hashContext } from "./turnContextItems.ts";
import { formatPreviousTurnInterruption } from "./previousTurnContext.ts";
import { formatSkillPreamble } from "./skillPreamble.ts";
import { stackContextSections } from "./stackContext.ts";
import { assembleTurnNotes } from "./turnNotes.ts";
import {
  agentInstructions,
  LEAD_BEHAVIOR,
  profileSections,
  selectPinnedMemories,
  stackPolicySections,
} from "./agentProfile.ts";
import { driveSections, planSections } from "./sectionDelivery.ts";
import { SEND_IMAGE_HINT } from "./workerBrief.ts";

export { buildAgentStableContext } from "./agentProfile.ts";

const PROVIDERS_WITH_SCUTTLE_TOOLS: ReadonlySet<ProviderKind> = new Set([
  "claude",
  "codex",
  "antigravity",
  "opencode",
  "muse",
]);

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
  readonly dataDir?: string | undefined;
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
  const storedHash = readThreadContextHash(db, thread.id);
  // A receipt can precede the first completed turn when the worker is steered mid-reply.
  const isFreshProviderSession =
    !isResumedSession ||
    (!hasCompletedTurn && storedHash === null) ||
    storedHash === "pending" ||
    storedHash === "compacted";
  const repo = planRepoDelivery({
    snapshot: repoContextScan,
    providerKind: effectiveKind,
    storedHash,
    isFreshProviderSession,
  });
  const stack = stackContextSections({
    db,
    providerKind: effectiveKind,
    personalSkillsDir: input.personalSkillsDir,
  });
  const drive = driveSections(thread, input.dataDir);
  const stackSections = Object.values(stack).filter(Boolean);
  const shared = { ...drive, ...stack };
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
    const captainSections: Readonly<Record<string, string>> = captain
      ? {
          "captain rules": [
            leadVoiceGuidelines(speaksThroughTools),
            AGENT_ORCHESTRATION_GUIDELINES,
          ].join("\n\n"),
          ...stackPolicySections(db, resolvedTiers),
        }
      : {};
    const turnReminder = captain ? reminder : "";
    const threadDelta = assembleThreadDelta(db, thread.id);
    const notes = assembleTurnNotes(db, thread, []);
    const childContext = activeDelegation
      ? formatChildDelegationContext(activeDelegation, readPerformanceTrackingEnabled(db))
      : "";
    const scope = activeDelegation
      ? "<scuttle_delegation_context>\n" + Autonomy.WORKER_SCOPE + "\n</scuttle_delegation_context>"
      : "";
    const intro = [...threadContext, ...ifPresent(handoff)];
    const stackNotice = readPendingThreadModelStackNotice(db, thread);
    const threadDelivery = planSections(
      {
        "worker scope": useSystemAppend ? "" : scope,
        delegation: childContext,
        ...captainSections,
        ...shared,
      },
      repo,
      storedHash,
      isFreshProviderSession,
    );
    const ctxSections = [
      ...ifPresent(planNotice),
      ...(isFreshProviderSession ? intro : []),
      ...(activeDelegation &&
      isResumedSession &&
      isFreshProviderSession &&
      !userPrompt.includes(activeDelegation.brief)
        ? [formatWorkerBrief(activeDelegation)]
        : []),
      ...threadDelivery.delta,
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
      ...threadDelivery.full,
      ...notes.fresh,
      ...ifPresent(threadDelta.header),
      ...ifPresent(stackNotice?.text ?? ""),
      ...ifPresent(turnReminder),
    ];

    return {
      ...packSections(
        useSystemAppend ? scope : "",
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
          system: joinedChars([...threadContext, scope, childContext, planNotice]),
          rules: joinedChars([
            ...Object.values(captainSections),
            ...stackSections,
            ...Object.values(drive),
          ]),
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
        ...threadDelivery.effects,
        results: seenResults(threadDelta.surfacedDelegations),
        memoryIds: [],
        shownItems: notes.shown,
        ...stackSeen(stackNotice, { kind: "thread", threadId: thread.id }),
      },
    };
  }

  const pinned = selectPinnedMemories(db, agent.id);
  const pinnedIds = pinned.map((memory) => memory.id);
  const profile = profileSections(
    db,
    agent,
    apiBaseUrl,
    resolvedTiers,
    pinned,
    useSystemAppend,
    speaksThroughTools,
  );
  const checkout = agent.kind === "orchestrator" ? "" : formatCheckoutContext(thread);
  const instructionsChars = agentInstructions(agent).length;
  const pinnedChars = profile["pinned memories"].length;
  const globalContext = formatGlobalAgentContext(db, agent);
  const delivery = planSections(
    { checkout, ...profile, "global context": globalContext, ...shared },
    repo,
    storedHash,
    isFreshProviderSession,
  );
  const profileHash = hashContext(delivery.hash);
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
    ...delivery.delta,
    ...(isFreshProviderSession ? ifPresent(handoff) : []),
    ...(isFreshProviderSession ? notes.fresh : notes.resumed),
    ...ifPresent(delta.header),
    ...ifPresent(stackNotice?.text ?? ""),
    ...ifPresent(interruption),
    ...ifPresent(reminder),
  ];
  const freshCtxSections = [
    ...ifPresent(planNotice),
    ...delivery.full,
    ...ifPresent(handoff),
    ...notes.fresh,
    ...ifPresent(delta.header),
    ...ifPresent(stackNotice?.text ?? ""),
    ...ifPresent(reminder),
  ];

  return {
    ...packSections(
      useSystemAppend ? LEAD_BEHAVIOR : "",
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
        system:
          joinedChars(Object.values(profile)) +
          (useSystemAppend ? LEAD_BEHAVIOR.length : 0) -
          instructionsChars -
          pinnedChars +
          planNotice.length,
        rules: instructionsChars + joinedChars([...stackSections, ...Object.values(drive)]),
        skills: skillPreambleChars,
        environment:
          pinnedChars +
          globalContext.length +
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
      ...delivery.effects,
      results: seenResults(delta.surfacedDelegations),
      memoryIds: [
        ...(delivery.changed.has("pinned memories") ? pinnedIds : []),
        ...notes.newMemoryIds,
      ],
      shownItems: notes.shown,
      ...stackSeen(stackNotice, { kind: "agent", agentId: agent.id }),
    },
  };
};
