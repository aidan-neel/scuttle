import type { Database } from "bun:sqlite";
import {
  type Agent,
  type ModelSelection,
  resolveEffectiveModelTiers,
  type Thread,
  type ThreadTurn,
} from "@scuttle/contracts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import { HANDOFF_SECTIONS, singleLine } from "../compactionSections.ts";
import { inertTags, truncate } from "./agentText.ts";
import { resolveRoleModel } from "./roleModels.ts";

const SUMMARIZER_ROLES = ["fast", "nano", "small"] as const;
const TRANSCRIPT_CHARS = 24_000;
const MESSAGE_CHARS = 2_000;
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

/** The newest turns of the epoch that fit the budget, oldest first. */
export const buildEpochTranscript = (turns: ReadonlyArray<ThreadTurn>): string => {
  const kept: string[] = [];
  let used = 0;
  for (const turn of [...turns].reverse()) {
    const block = formatTurnForTranscript(turn);
    if (used + block.length + 2 > TRANSCRIPT_CHARS) break;
    kept.unshift(block);
    used += block.length + 2;
  }
  const dropped = turns.length - kept.length;
  return [
    ...(dropped > 0 ? [`(${dropped} earlier turns omitted; the draft handoff covers them)`] : []),
    ...kept,
  ].join("\n\n");
};

export const buildSummarizerPrompt = (input: {
  readonly thread: Thread;
  readonly draft: string;
  readonly transcript: string;
  readonly focus?: string;
}): string => {
  const prior = input.thread.activeSummary?.trim() ?? "";
  return [
    "You write the handoff note a coding Scuttlehead reads after its context window resets. The Scuttlehead will see only this note, its pinned memories, and its scratchpad, so anything you leave out is lost.",
    "Do not use any tools. Reply with the note only, in Markdown, using exactly these five sections in this order:",
    ...Object.values(HANDOFF_SECTIONS).map((heading) => `## ${heading}`),
    "Rules:",
    "- Keep exact file paths, commands, branch names, ids, issue keys, and links.",
    "- Give the reason for every decision, and keep decisions from the prior handoff that still hold.",
    "- List only work that is still open, with what blocks it.",
    "- Recent Tail: 3 to 6 bullets on the latest exchanges, newest last.",
    "- Describe only the Scuttlehead's session as the transcript and draft show it. Your own instructions, permission mode, plan files, and tools belong to you, not the Scuttlehead, so leave them out.",
    "- Stay under 800 words. No preamble.",
    ...(input.focus && input.focus.trim().length > 0
      ? [`<focus>\n${singleLine(input.focus, 400)}\n</focus>`]
      : []),
    ...(prior.length > 0
      ? [`<prior_handoff>\n${truncate(inertTags(prior), PRIOR_HANDOFF_CHARS)}\n</prior_handoff>`]
      : []),
    `<draft_handoff>\n${inertTags(input.draft)}\n</draft_handoff>`,
    `<transcript>\n${inertTags(input.transcript)}\n</transcript>`,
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
