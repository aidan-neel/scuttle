import type { Database } from "bun:sqlite";
import {
  type Agent,
  type ModelSelection,
  resolveEffectiveModelTiers,
  type Thread,
  type ThreadTurn,
} from "@scuttle/contracts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import { findLatestSubstantiveUserRequest } from "../compactionSummary.ts";
import { HANDOFF_SECTIONS, singleLine } from "../compactionSections.ts";
import { inertTags, truncate } from "./agentText.ts";
import { resolveRoleModel } from "./roleModels.ts";

const SUMMARIZER_ROLES = ["fast", "nano", "small"] as const;
const TRANSCRIPT_CHARS = 24_000;
const MESSAGE_CHARS = 2_000;
const ACTIVE_REQUEST_CHARS = 4_000;
const PRIOR_HANDOFF_CHARS = 4_000;
export const SEMANTIC_BODY_CHARS = 5_500;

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
  const tools = turn.activities
    .slice(-8)
    .map((a) => (a.detail ? `${a.label} (${singleLine(a.detail, 120)})` : a.label));
  return [
    `User: ${truncate(turn.userMessage.trim(), MESSAGE_CHARS)}`,
    turn.assistantMessage.trim().length > 0
      ? `Assistant: ${truncate(turn.assistantMessage.trim(), MESSAGE_CHARS)}`
      : `Assistant (${turn.status}): ${turn.error ? singleLine(turn.error, 300) : "(no reply)"}`,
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

const latestRequestFromTranscript = (transcript: string): string | undefined => {
  const blocks = transcript.split(/\n{2,}/);
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const match = /^User: ([\s\S]*?)(?=\n(?:Assistant|Tools):|$)/.exec(blocks[index]!.trim());
    const text = match?.[1]?.trim();
    if (text) return text;
  }
  return undefined;
};

/** The newest turns of the epoch that fit the budget, oldest first. */
export const buildEpochTranscript = (turns: ReadonlyArray<ThreadTurn>): string => {
  const active = findLatestSubstantiveUserRequest(turns);
  const activeBlock = active
    ? `<active_request>\n${protectBlockText(boundActiveRequest(active.text))}\n</active_request>`
    : undefined;
  const budget = Math.max(0, TRANSCRIPT_CHARS - (activeBlock ? activeBlock.length + 4 : 0) - 120);
  const kept: string[] = [];
  let used = 0;
  for (const turn of [...turns].reverse()) {
    const block = formatTurnForTranscript(turn);
    if (used + block.length + 2 > budget) break;
    kept.unshift(block);
    used += block.length + 2;
  }
  const dropped = turns.length - kept.length;
  return [
    ...(dropped > 0 ? [`(${dropped} earlier turns omitted; the draft handoff covers them)`] : []),
    ...(activeBlock ? [activeBlock] : []),
    ...kept,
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
    extracted.activeRequest ||
    latestRequestFromTranscript(extracted.transcript);
  const activeRequest = activeText ? protectBlockText(boundActiveRequest(activeText)) : undefined;
  return [
    "You write the handoff note a coding agent reads after its context window resets. The agent will see only this note, its pinned memories, and its scratchpad, so anything you leave out is lost.",
    "Do not use any tools. Reply with the note only, in Markdown, using exactly these five sections in this order:",
    ...Object.values(HANDOFF_SECTIONS).map((heading) => `## ${heading}`),
    "Rules:",
    "- Keep exact file paths, commands, branch names, ids, issue keys, and links.",
    "- Give the reason for every decision, and keep decisions from the prior handoff that still hold.",
    "- Preserve the full scope of the user's active request: every item, checklist entry, and PR, what is completed versus still open, and any autonomy intent so the resumed session keeps going until every requested item is done.",
    "- List only work that is still open, with what blocks it.",
    "- Recent Tail: 3 to 6 bullets on the latest exchanges, newest last.",
    "- Describe only the agent's session as the transcript and draft show it. Your own instructions, permission mode, plan files, and tools belong to you, not the agent, so leave them out.",
    "- Stay under 800 words. No preamble.",
    ...(activeRequest ? [`<active_request>\n${activeRequest}\n</active_request>`] : []),
    ...(input.focus && input.focus.trim().length > 0
      ? [`<focus>\n${singleLine(input.focus, 400)}\n</focus>`]
      : []),
    ...(prior.length > 0
      ? [`<prior_handoff>\n${truncate(inertTags(prior), PRIOR_HANDOFF_CHARS)}\n</prior_handoff>`]
      : []),
    `<draft_handoff>\n${inertTags(input.draft)}\n</draft_handoff>`,
    `<transcript>\n${inertTags(extracted.transcript)}\n</transcript>`,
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
