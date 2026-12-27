import type { Database } from "bun:sqlite";
import {
  type Agent,
  type ModelSelection,
  type ProviderKind,
  resolveEffectiveModelTiers,
  type Thread,
  type ThreadTurn,
} from "@scuttle/contracts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import { extractDecisions } from "../compactionDecisions.ts";
import { findLatestSubstantiveUserRequest, MAX_SUMMARY_CHARS } from "../compactionSummary.ts";
import { HANDOFF_SECTIONS, singleLine } from "../compactionSections.ts";
import { privateNotes } from "../turnThoughts.ts";
import { inertTags, truncate } from "./agentText.ts";
import { resolveRoleModel } from "./roleModels.ts";

const SUMMARIZER_ROLES = ["fast", "nano", "small"] as const;
const TRANSCRIPT_CHARS = 24_000;
const MIN_TRANSCRIPT_CHARS = 6_000;
const PROMPT_CHARS = 96_000;
/** Windows caps a command line at 32,767 characters and Linux caps one argument at 128 KiB. */
const ARGUMENT_PROMPT_CHARS = process.platform === "win32" ? 30_000 : 40_000;
const ARGUMENT_PROMPT_KINDS: ReadonlySet<ProviderKind> = new Set([
  "cursor",
  "devin",
  "mistral-vibe",
]);
const INSTRUCTION_CHARS = 3_000;
const RECENT_SHARE = 0.6;
const MIN_DIGEST_CHARS = 160;
const MAX_DIGEST_CHARS = 700;
const MESSAGE_CHARS = 2_000;
const NOTE_CHARS = 1_500;
const ACTIVE_REQUEST_CHARS = 4_000;
export const SEMANTIC_BODY_CHARS = 8_500;

/** The Bot's cheapest summarizing model: its fast tier, else nano, else small. */
export const resolveSummarizerModel = (
  db: Database,
  agent: Pick<Agent, "id" | "projectId" | "modelStack">,
): ModelSelection | undefined => {
  const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId: agent.projectId,
    agentId: agent.id,
  });
  for (const role of SUMMARIZER_ROLES) {
    const found = resolveRoleModel(tiers, agent, role);
    if (found) return found.model;
  }
  return undefined;
};

const formatTurnForTranscript = (turn: ThreadTurn): string => {
  const notes = privateNotes(turn);
  const tools = turn.activities
    .filter((a) => a.kind !== "thinking")
    .slice(-8)
    .map((a) => (a.detail ? `${a.label} (${singleLine(a.detail, 120)})` : a.label));
  return [
    `User: ${truncate(turn.userMessage.trim(), MESSAGE_CHARS)}`,
    turn.assistantMessage.trim().length > 0
      ? `Assistant: ${truncate(turn.assistantMessage.trim(), MESSAGE_CHARS)}`
      : `Assistant (${turn.status}): ${turn.error ? singleLine(turn.error, 300) : "(no reply)"}`,
    ...(notes.length > 0 ? [`Private notes: ${notes.slice(-NOTE_CHARS)}`] : []),
    ...(tools.length > 0 ? [`Tools: ${tools.join("; ")}`] : []),
  ].join("\n");
};

const ACTIVE_REQUEST_BLOCK = /<active_request>\n?([\s\S]*?)\n?<\/active_request>/;

const protectBlockText = (text: string): string =>
  inertTags(text).replace(
    /<(?=\s*\/?\s*(?:active_request|focus|transcript|draft_handoff|prior_handoff)\b)/gi,
    "&lt;",
  );

const boundActiveRequest = (text: string): string =>
  truncate(
    text
      .trim()
      .replace(/\r\n?/g, "\n")
      .replace(/\n{3,}/g, "\n\n"),
    ACTIVE_REQUEST_CHARS,
  );

const extractActiveRequestBlock = (
  transcript: string,
): { readonly activeRequest?: string; readonly transcript: string } => {
  const match = ACTIVE_REQUEST_BLOCK.exec(transcript);
  if (!match) return { transcript };
  const activeRequest = match[1]?.trim();
  const remaining = transcript
    .replace(match[0], "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    ...(activeRequest ? { activeRequest } : {}),
    transcript: remaining,
  };
};

const formatTurnDigest = (turn: ThreadTurn, maxChars: number): string => {
  const reply = turn.assistantMessage.trim() || turn.error || privateNotes(turn) || "(no reply)";
  const reasons = extractDecisions([turn]).map((line) => line.replace(/^- /, ""));
  const share = Math.floor((maxChars - 24) / (reasons.length > 0 ? 3 : 2));
  return [
    `- User: ${singleLine(turn.userMessage, share)}`,
    `Reply: ${singleLine(reply, share)}`,
    ...(reasons.length > 0 ? [`Why: ${singleLine(reasons.join(" "), share)}`] : []),
  ].join(" | ");
};

/** One line per older turn, oldest first. When even those overflow, plain wake-ups go first. */
const digestOlderTurns = (turns: ReadonlyArray<ThreadTurn>, budget: number) => {
  const perTurn = Math.min(
    MAX_DIGEST_CHARS,
    Math.max(MIN_DIGEST_CHARS, Math.floor(budget / Math.max(1, turns.length)) - 1),
  );
  const newestFirst = turns.map((turn, index) => ({ turn, index })).reverse();
  const matters = ({ turn }: { readonly turn: ThreadTurn }) =>
    (turn.origin ?? "user") === "user" || extractDecisions([turn]).length > 0;
  return [...newestFirst.filter(matters), ...newestFirst.filter((entry) => !matters(entry))]
    .slice(0, Math.floor(budget / (perTurn + 1)))
    .sort((a, b) => a.index - b.index)
    .map(({ turn }) => formatTurnDigest(turn, perTurn));
};

const newestThatFit = (blocks: ReadonlyArray<string>, budget: number): ReadonlyArray<string> => {
  const kept: string[] = [];
  let used = 0;
  for (const block of [...blocks].reverse()) {
    if (used + block.length + 2 > budget) {
      if (kept.length === 0) kept.push(truncate(block, budget));
      break;
    }
    kept.unshift(block);
    used += block.length + 2;
  }
  return kept;
};

/** How much transcript fits beside the draft and prior handoff in this provider's prompt. */
export const transcriptBudget = (
  kind: ProviderKind,
  thread: Pick<Thread, "activeSummary">,
  draft: string,
): number => {
  const prompt = ARGUMENT_PROMPT_KINDS.has(kind) ? ARGUMENT_PROMPT_CHARS : PROMPT_CHARS;
  const prior = Math.min(thread.activeSummary?.length ?? 0, MAX_SUMMARY_CHARS);
  return Math.max(MIN_TRANSCRIPT_CHARS, prompt - INSTRUCTION_CHARS - draft.length - prior);
};

/** The whole epoch, oldest first: the newest turns in full and older ones as one-line digests. */
export const buildEpochTranscript = (
  turns: ReadonlyArray<ThreadTurn>,
  maxChars = TRANSCRIPT_CHARS,
): string => {
  const active = findLatestSubstantiveUserRequest(turns);
  const activeBlock = active
    ? `<active_request>\n${protectBlockText(boundActiveRequest(active.text))}\n</active_request>`
    : undefined;
  const budget = Math.max(0, maxChars - (activeBlock ? activeBlock.length + 4 : 0) - 160);
  const blocks = turns.map(formatTurnForTranscript);
  const total = blocks.reduce((sum, block) => sum + block.length + 2, 0);
  const recent = total <= budget ? blocks : newestThatFit(blocks, budget * RECENT_SHARE);
  const older = turns.slice(0, turns.length - recent.length);
  const digests = digestOlderTurns(
    older,
    budget - recent.reduce((sum, block) => sum + block.length + 2, 0),
  );
  const omitted = older.length - digests.length;
  return [
    ...(older.length > 0
      ? [
          `(${digests.length} older turns shortened to one line each${omitted > 0 ? `, ${omitted} omitted` : ""}; newer turns follow in full)`,
        ]
      : []),
    ...(activeBlock ? [activeBlock] : []),
    ...(digests.length > 0 ? [digests.join("\n")] : []),
    ...recent,
  ].join("\n\n");
};

export const buildSummarizerPrompt = (input: {
  readonly thread: Thread;
  readonly draft: string;
  readonly transcript: string;
  readonly focus?: string;
  readonly activeRequest?: string;
  readonly turns?: ReadonlyArray<ThreadTurn>;
}): string => {
  const prior = input.thread.activeSummary?.trim() ?? "";
  const extracted = extractActiveRequestBlock(input.transcript);
  const activeText =
    input.activeRequest?.trim() ||
    (input.turns ? findLatestSubstantiveUserRequest(input.turns)?.text : undefined) ||
    extracted.activeRequest;
  const activeRequest = activeText ? protectBlockText(boundActiveRequest(activeText)) : undefined;
  return [
    "You write the handoff note a coding agent reads after its context window resets. The agent will see only this note, its pinned memories, and its scratchpad, so anything you leave out is lost.",
    "Do not use any tools. Reply with the note only, in Markdown, using exactly these five sections in this order:",
    ...Object.values(HANDOFF_SECTIONS).map((heading) => `## ${heading}`),
    "Rules:",
    "- Keep exact file paths, commands, branch names, ids, issue keys, and links.",
    "- Give the reason for every decision, and keep decisions from the prior handoff that still hold.",
    "- Under Goal / Focus, after the goal, list every standing instruction, preference, or limit the user gave at any point in the session or the prior handoff, one bullet each, unless the user later replaced it.",
    "- The transcript may open with one-line digests of older turns. Read each one: a decision, root cause, or finding there counts as much as one from the newest turns.",
    "- Preserve the full scope of the user's active request: every item, checklist entry, and PR, what is completed versus still open, and any autonomy intent so the resumed session keeps going until every requested item is done.",
    "- List only work that is still open, with what blocks it.",
    "- Recent Tail: 3 to 6 bullets on the latest exchanges, newest last.",
    "- Describe only the agent's session as the transcript and draft show it. Your own instructions, permission mode, plan files, and tools belong to you, not the agent, so leave them out.",
    "- Stay under 1,100 words. No preamble.",
    ...(activeRequest ? [`<active_request>\n${activeRequest}\n</active_request>`] : []),
    ...(input.focus && input.focus.trim().length > 0
      ? [`<focus>\n${singleLine(input.focus, 400)}\n</focus>`]
      : []),
    ...(prior.length > 0
      ? [`<prior_handoff>\n${truncate(inertTags(prior), MAX_SUMMARY_CHARS)}\n</prior_handoff>`]
      : []),
    `<draft_handoff>\n${inertTags(input.draft)}\n</draft_handoff>`,
    `<transcript>\n${inertTags(extracted.transcript)}\n</transcript>`,
    "Write the note now. First go through the transcript from its oldest line for the user's standing instructions and for decisions, causes, and findings that still matter, and include each one. Routine steps can go.",
  ].join("\n\n");
};

const SECTION_PATTERNS = [/goal/i, /decision/i, /file/i, /open work|blocker/i, /recent tail/i];

/** The model's note when it has all five sections, cut at a section boundary to fit. */
export const parseSemanticHandoff = (reply: string): string | undefined => {
  const unfenced = reply.replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i, "$1");
  const start = unfenced.search(/^##\s+/m);
  if (start === -1) return undefined;
  const body = unfenced.slice(start).trim();
  const headings = [...body.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!);
  if (!SECTION_PATTERNS.every((pattern) => headings.some((h) => pattern.test(h)))) return undefined;
  if (body.length <= SEMANTIC_BODY_CHARS) return inertTags(body);
  const cut = body.slice(0, SEMANTIC_BODY_CHARS);
  const lastHeading = cut.lastIndexOf("\n## ");
  return inertTags(`${(lastHeading > 0 ? cut.slice(0, lastHeading) : cut).trimEnd()}\n...`);
};
