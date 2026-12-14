import type { Database } from "bun:sqlite";
import {
  AgentMemoryCategory,
  SCRATCHPAD_MAX_CHARS,
  type Thread,
  type ThreadTurn,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { HANDOFF_SECTIONS, parseHandoffSections, singleLine } from "../compactionSections.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import { inertTags, truncate } from "./agentText.ts";
import { readDelegationByChildThreadId } from "./agentWorkStore.ts";
import { buildEpochTranscript } from "./handoffSummarizer.ts";
import { AgentServiceError } from "./errors.ts";

export const MAX_SEED_MEMORIES = 6;
const MAX_PINNED_SEEDS = 3;
const PURPOSE_CHARS = 400;
const MEMORY_TITLE_CHARS = 120;
const MEMORY_CONTENT_CHARS = 1_200;
const CONVENTIONS_CHARS = MEMORY_CONTENT_CHARS;
const PRIOR_SUMMARY_CHARS = 4_000;

const NonBlank = Schema.String.check(Schema.isPattern(/\S/));

const SeedMemory = Schema.Struct({
  category: AgentMemoryCategory,
  title: NonBlank.check(Schema.isMaxLength(MEMORY_TITLE_CHARS)),
  content: NonBlank.check(Schema.isMaxLength(MEMORY_CONTENT_CHARS)),
  pinned: Schema.Boolean,
});
export type SeedMemory = typeof SeedMemory.Type;

const PromotionSeedSchema = Schema.Struct({
  name: NonBlank.check(Schema.isMaxLength(120)),
  purpose: Schema.String.check(Schema.isMaxLength(PURPOSE_CHARS)),
  conventions: Schema.String.check(Schema.isMaxLength(CONVENTIONS_CHARS)),
  memories: Schema.Array(SeedMemory),
  scratchpad: Schema.String.check(Schema.isMaxLength(SCRATCHPAD_MAX_CHARS)),
});

export interface PromotionSeed {
  readonly name?: string;
  readonly purpose: string;
  readonly conventions: string;
  readonly memories: ReadonlyArray<SeedMemory>;
  readonly scratchpad: string;
}

const decodeSeed = Schema.decodeUnknownOption(Schema.fromJsonString(PromotionSeedSchema));

const normalizeSeed = (seed: typeof PromotionSeedSchema.Type): PromotionSeed => {
  let pinned = 0;
  const memories = seed.memories.slice(0, MAX_SEED_MEMORIES).map((memory) => {
    const keepPinned = memory.pinned && pinned < MAX_PINNED_SEEDS;
    if (keepPinned) pinned += 1;
    return {
      category: memory.category,
      title: singleLine(memory.title, MEMORY_TITLE_CHARS),
      content: inertTags(memory.content.trim()),
      pinned: keepPinned,
    };
  });
  return {
    name: singleLine(seed.name, 120),
    purpose: singleLine(seed.purpose, PURPOSE_CHARS),
    conventions: inertTags(seed.conventions.trim()),
    memories,
    scratchpad: inertTags(seed.scratchpad.trim()),
  };
};

export const parsePromotionSeed = (reply: string): PromotionSeed | undefined => {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/i.exec(reply);
  const candidate = fenced ? fenced[1]! : reply;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  const decoded = decodeSeed(candidate.slice(start, end + 1));
  return decoded._tag === "Some" ? normalizeSeed(decoded.value) : undefined;
};

const PROMPT_DELIMITER = /<(?=\s*\/?\s*(?:transcript|prior_handoff|thread|scuttle_))/gi;

/** Keeps quoted thread text from closing the block it is shown in or opening a new one. */
export const neutralizeDelimiters = (text: string): string =>
  text.replace(PROMPT_DELIMITER, "&lt;");

const attributeValue = (text: string, maxChars: number): string =>
  singleLine(text, maxChars).replace(/[<>"]/g, "'");

export const buildPromotionPrompt = (input: {
  readonly thread: Thread;
  readonly turns: ReadonlyArray<ThreadTurn>;
}): string => {
  const prior = input.thread.activeSummary?.trim() ?? "";
  return [
    "A user is promoting a coding thread into a persistent Scuttlehead: a lead that keeps this thread as its home and remembers what the thread learned. Read the thread and write the Scuttlehead's starting profile.",
    "Do not use any tools. Reply with one JSON object and nothing else, with exactly these keys:",
    '- "name": a short Scuttlehead name for the thread\'s ongoing job (at most 6 words).',
    `- "purpose": one sentence, at most ${PURPOSE_CHARS} characters, on what this Scuttlehead is for.`,
    `- "conventions": Markdown, at most ${CONVENTIONS_CHARS} characters, of working rules and conventions this thread established. Empty string when none.`,
    `- "memories": at most ${MAX_SEED_MEMORIES} durable items, each {"category": one of ${AgentMemoryCategory.literals.join(", ")}, "title", "content", "pinned"}. Pin at most ${MAX_PINNED_SEEDS}, only invariants the Scuttlehead must always see.`,
    `- "scratchpad": Markdown of the thread's open work, current state, and next steps, at most ${SCRATCHPAD_MAX_CHARS} characters.`,
    "Rules: keep exact file paths, commands, branch names, ids, and links. Record decisions with their reasons. Never include secrets. Describe only what the thread shows.",
    `<thread title="${attributeValue(input.thread.title, 120)}" branch="${attributeValue(input.thread.branch, 80)}" project="${attributeValue(input.thread.projectName, 60)}" />`,
    ...(prior.length > 0
      ? [
          `<prior_handoff>\n${neutralizeDelimiters(truncate(prior, PRIOR_SUMMARY_CHARS))}\n</prior_handoff>`,
        ]
      : []),
    `<transcript>\n${neutralizeDelimiters(buildEpochTranscript(input.turns))}\n</transcript>`,
  ].join("\n\n");
};

/** Model-extracted conventions stay unpinned memory, never persistent system instructions. */
export const seedMemoryDrafts = (seed: PromotionSeed | null): ReadonlyArray<SeedMemory> => {
  if (seed === null) return [];
  const hasConventions = seed.conventions.length > 0;
  return [
    ...seed.memories.slice(0, hasConventions ? MAX_SEED_MEMORIES - 1 : MAX_SEED_MEMORIES),
    ...(hasConventions
      ? [
          {
            category: "convention" as const,
            title: "Conventions from the origin thread",
            content: seed.conventions,
            pinned: false,
          },
        ]
      : []),
  ];
};

const stripMarkdown = (line: string): string =>
  line
    .replace(/^[-*+]\s+/, "")
    .replace(/[*_`]/g, "")
    .trim();

export const truncateClean = (text: string, maxChars: number): string => {
  const compact = text.trim().replace(/\s+/g, " ");
  if (compact.length <= maxChars) return compact;
  const cut = compact.slice(0, maxChars - 3);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxChars / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}...`;
};

const realTurns = (turns: ReadonlyArray<ThreadTurn>) =>
  turns.filter((turn) => turn.origin !== "bounce" && turn.userMessage.trim().length > 0);

export const hasPromotableHistory = (thread: Thread, turns: ReadonlyArray<ThreadTurn>): boolean =>
  realTurns(turns).length > 0 || (thread.activeSummary?.trim().length ?? 0) > 0;

const goalFromSummary = (summary: string): string => {
  const goalLines = parseHandoffSections(summary).get(HANDOFF_SECTIONS.goal) ?? [];
  return goalLines.map(stripMarkdown).filter(Boolean).join(" ");
};

export const fallbackPromotionSeed = (
  thread: Thread,
  turns: ReadonlyArray<ThreadTurn>,
): PromotionSeed => {
  const summary = thread.activeSummary?.trim() ?? "";
  const used = realTurns(turns);
  const first = used[0];
  const latest = used.at(-1);
  const goal = (summary.length > 0 ? goalFromSummary(summary) : "") || first?.userMessage || "";
  const latestExchange = latest
    ? [
        `User: ${truncateClean(latest.userMessage, 500)}`,
        latest.assistantMessage.trim().length > 0
          ? `Assistant: ${truncateClean(latest.assistantMessage, 900)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  const scratchpad = summary.length > 0 ? summary : latestExchange;
  const memories: SeedMemory[] = [];
  if (goal.trim().length > 0) {
    memories.push({
      category: "context",
      title: "Origin thread goal",
      content: truncateClean(
        `This Scuttlehead was promoted from the thread "${singleLine(thread.title, 120)}". Goal: ${goal}`,
        MEMORY_CONTENT_CHARS,
      ),
      pinned: true,
    });
  }
  const leftOff = summary.length > 0 ? summary : used.length > 1 ? latestExchange : "";
  if (leftOff.length > 0) {
    memories.push({
      category: "context",
      title: "Where the origin thread left off",
      content: truncate(inertTags(leftOff), MEMORY_CONTENT_CHARS),
      pinned: false,
    });
  }
  return {
    purpose: truncateClean(goal, PURPOSE_CHARS),
    conventions: "",
    memories,
    scratchpad: truncate(inertTags(scratchpad), SCRATCHPAD_MAX_CHARS),
  };
};

const hasRunningTurn = (db: Database, threadId: string): boolean =>
  db
    .query<{ readonly present: number }, [string]>(
      "SELECT 1 AS present FROM turns WHERE thread_id = ? AND status = 'running' LIMIT 1",
    )
    .get(threadId) !== null;

interface RevisionRow {
  readonly turn_count: number;
  readonly last_seq: number;
  readonly last_completed_at: string;
}

/** Changes whenever a turn starts, finishes, or the thread's handoff summary moves. */
export const promotionRevision = (db: Database, thread: Thread): string => {
  const row = db
    .query<RevisionRow, [string]>(
      "SELECT COUNT(*) AS turn_count, COALESCE(MAX(seq), -1) AS last_seq, COALESCE(MAX(completed_at), '') AS last_completed_at FROM turns WHERE thread_id = ?",
    )
    .get(thread.id);
  return JSON.stringify([
    row?.turn_count ?? 0,
    row?.last_seq ?? -1,
    row?.last_completed_at ?? "",
    thread.activeSummary ?? "",
  ]);
};

export const promotionBlock = (db: Database, thread: Thread): AgentServiceError | null => {
  const existing = readAgentByPrimaryThreadId(db, thread.id);
  if (existing !== null) {
    return new AgentServiceError({
      reason: "conflict",
      detail: `This thread is already the home of Scuttlehead "${existing.name}".`,
    });
  }
  if (thread.status.kind === "running" || hasRunningTurn(db, thread.id)) {
    return new AgentServiceError({
      reason: "conflict",
      detail: "Stop the running turn before promoting this thread to a Scuttlehead.",
    });
  }
  if (thread.status.kind === "needs-input") {
    return new AgentServiceError({
      reason: "conflict",
      detail: "Answer the pending approval before promoting this thread to a Scuttlehead.",
    });
  }
  const worker = readDelegationByChildThreadId(db, thread.id);
  if (worker !== null) {
    return new AgentServiceError({
      reason: "invalid",
      detail: `This thread is a delegated worker ("${worker.title}"). Promote a standalone thread instead.`,
    });
  }
  return null;
};
