import type { Database } from "bun:sqlite";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import {
  buildLiveStateSections,
  formatHandoffHeader,
  formatSection,
  HANDOFF_SECTIONS,
  parseHandoffSections,
  singleLine,
} from "./compactionSections.ts";
import { truncate } from "./agent/agentText.ts";
import { privateNotes } from "./turnThoughts.ts";

export const MAX_SUMMARY_CHARS = 8_000;
const MAX_TAIL_TURNS = 12;
const MAX_DECISIONS = 8;
const MAX_FILES = 16;
const MAX_CARRIED_OPEN_WORK = 4;
const LEGACY_HANDOFF_BUDGET = 1_200;
const MAX_GOAL_CHARS = 2_800;
const MAX_ACTIVE_REQUEST_CHARS = 1_800;
const MAX_STARTED_FROM_CHARS = 300;
const MAX_NOTE_CHARS = 320;
const MAX_OPEN_FROM_REPLY = 4;
const MAX_OPEN_FROM_REPLY_CHARS = 220;

const FILE_PATH =
  /(?<![\w/.:-])((?:\.{1,2}\/|\/)?(?:[\w@.-]+\/)+[\w@.-]+\.[A-Za-z0-9]{1,8}|[\w.-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|rs|toml|ya?ml|py|go|sql|css|html|sh))(?![\w/-])/g;
const DECISION_CUE =
  /\b(?:decid\w*|chose|chosen|choos\w*|going with|went with|instead of|because|so that|trade-?off|rather than|picked|settled on)\b/i;

const currentEpochTurns = (thread: Thread, turns: ReadonlyArray<ThreadTurn>) => {
  const epoch = thread.sessionEpoch ?? 0;
  return turns.filter((t) => (t.sessionEpoch ?? 0) === epoch && t.origin !== "bounce");
};

const dedupeNewestFirst = (items: ReadonlyArray<string>, limit: number): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
    if (kept.length >= limit) break;
  }
  return kept;
};

const turnTexts = (turn: ThreadTurn): ReadonlyArray<string> => [
  turn.userMessage,
  turn.assistantMessage,
  ...turn.activities.flatMap((a) => [a.label, a.detail ?? ""]),
];

/** File paths the epoch touched or named, newest first. */
export const extractFilePaths = (turns: ReadonlyArray<ThreadTurn>): ReadonlyArray<string> =>
  dedupeNewestFirst(
    [...turns]
      .reverse()
      .flatMap((turn) => turnTexts(turn).flatMap((text) => [...text.matchAll(FILE_PATH)]))
      .map((match) => match[1]!)
      .filter((path) => !/^\d+(\.\d+)+$/.test(path) && !path.includes("://")),
    MAX_FILES,
  );

/** Sentences where the assistant explained a choice, newest first. */
export const extractDecisions = (turns: ReadonlyArray<ThreadTurn>): ReadonlyArray<string> =>
  dedupeNewestFirst(
    [...turns]
      .reverse()
      .flatMap((turn) =>
        `${turn.assistantMessage}\n${privateNotes(turn)}`
          .replace(/```[\s\S]*?```/g, " ")
          .split(/(?<=[.!?])\s+|\n+/)
          .filter((sentence) => DECISION_CUE.test(sentence) && sentence.trim().length > 20),
      )
      .map((sentence) => `- ${singleLine(sentence.replace(/^[-*\d.)\s]+/, ""), 220)}`),
    MAX_DECISIONS,
  );

const formatTurnBlock = (turn: ThreadTurn): string => {
  const lines = [`- User: ${singleLine(turn.userMessage, 240)}`];
  if (turn.assistantMessage.trim().length > 0) {
    lines.push(`  Assistant: ${singleLine(turn.assistantMessage, 320)}`);
  } else if (turn.error) {
    lines.push(`  Error (${turn.status}): ${singleLine(turn.error, 200)}`);
  }
  const notes = privateNotes(turn);
  if (notes.length > 0) lines.push(`  Notes: ${singleLine(notes.slice(-MAX_NOTE_CHARS), 320)}`);
  const tools = turn.activities.filter((a) => a.kind !== "thinking");
  if (tools.length > 0) {
    lines.push(
      `  Tools: ${tools
        .slice(-5)
        .map((a) => a.label)
        .join(", ")}`,
    );
  }
  return lines.join("\n");
};

/** The latest turns that fit the budget, oldest first, so the newest is never dropped. */
export const formatRecentTail = (turns: ReadonlyArray<ThreadTurn>, budget: number): string => {
  const heading = `## ${HANDOFF_SECTIONS.tail}`;
  if (turns.length === 0) return `${heading}\n(no turns this epoch)`;
  const kept: string[] = [];
  let used = heading.length;
  for (const turn of turns.slice(-MAX_TAIL_TURNS).reverse()) {
    const block = formatTurnBlock(turn);
    if (used + 1 + block.length <= budget) {
      kept.unshift(block);
      used += 1 + block.length;
      continue;
    }
    if (kept.length === 0) kept.unshift(truncate(block, Math.max(120, budget - used - 1)));
    break;
  }
  return `${heading}\n${kept.join("\n")}`;
};

const TRIVIAL_PHRASES = new Set([
  "ok",
  "okay",
  "yes",
  "yep",
  "yeah",
  "yup",
  "sure",
  "alright",
  "fine",
  "good",
  "great",
  "cool",
  "nice",
  "continue",
  "proceed",
  "go ahead",
  "go on",
  "carry on",
  "keep going",
  "next",
  "done",
  "sounds good",
  "looks good",
  "lgtm",
  "ship it",
  "do it",
  "thanks",
  "thank you",
  "thx",
  "ty",
  "cheers",
  "hi",
  "hello",
  "hey",
  "hiya",
  "yo",
  "howdy",
  "sup",
  "good morning",
  "good afternoon",
  "good evening",
  "morning",
  "afternoon",
  "evening",
]);

const ACK_TOKENS = new Set([
  "ok",
  "okay",
  "yes",
  "yeah",
  "yep",
  "yup",
  "sure",
  "alright",
  "fine",
  "good",
  "great",
  "cool",
  "nice",
  "continue",
  "proceed",
  "go",
  "ahead",
  "on",
  "carry",
  "keep",
  "going",
  "next",
  "done",
  "sounds",
  "looks",
  "lgtm",
  "ship",
  "it",
  "do",
  "thanks",
  "thank",
  "you",
  "thx",
  "ty",
  "cheers",
  "please",
  "then",
  "now",
]);

export const isTrivialUserMessage = (message: string): boolean => {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length === 0) return true;
  if (TRIVIAL_PHRASES.has(normalized)) return true;
  if (
    /^(?:hi|hello|hey|hiya|yo|howdy|sup|good (?:morning|afternoon|evening)|morning|afternoon|evening)(?: there)?$/.test(
      normalized,
    )
  ) {
    return true;
  }
  return normalized.length <= 20 && normalized.split(" ").every((token) => ACK_TOKENS.has(token));
};

const isUserOrigin = (origin: ThreadTurn["origin"]): boolean =>
  origin === undefined || origin === "user";

export interface SubstantiveUserRequest {
  readonly index: number;
  readonly turn: ThreadTurn;
  readonly text: string;
}

const isSubstantiveUserTurn = (turn: ThreadTurn): boolean => {
  if (!isUserOrigin(turn.origin)) return false;
  const text = turn.userMessage.trim();
  return text.length > 0 && !isTrivialUserMessage(text);
};

export const findLatestSubstantiveUserRequest = (
  turns: ReadonlyArray<ThreadTurn>,
): SubstantiveUserRequest | undefined => {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index]!;
    if (!isSubstantiveUserTurn(turn)) continue;
    return { index, turn, text: turn.userMessage.trim() };
  }
  return undefined;
};

const findEarliestSubstantiveUserRequest = (
  turns: ReadonlyArray<ThreadTurn>,
): SubstantiveUserRequest | undefined => {
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index]!;
    if (!isSubstantiveUserTurn(turn)) continue;
    return { index, turn, text: turn.userMessage.trim() };
  }
  return undefined;
};

const findFirstUserTurn = (turns: ReadonlyArray<ThreadTurn>): ThreadTurn | undefined =>
  turns.find((turn) => isUserOrigin(turn.origin) && turn.userMessage.trim().length > 0);

const sanitizeRequestLine = (line: string): string =>
  line.replace(/^(\s*)#+(?=\s|$)\s*/, "$1").trimEnd();

const formatRequestLines = (
  label: string,
  text: string,
  maxChars: number,
): ReadonlyArray<string> => {
  const normalized = text
    .trim()
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  if (normalized.length === 0) return [];
  const bounded = truncate(normalized, maxChars);
  const lines = bounded
    .split("\n")
    .map(sanitizeRequestLine)
    .filter((line) => line.trim().length > 0);
  if (lines.length <= 1) return [`${label}: ${singleLine(lines[0] ?? "", maxChars)}`];
  return [`${label}: ${lines[0]!.trim()}`, ...lines.slice(1)];
};

const OPEN_WORK_CUE =
  /\b(?:todo|to-?do|remaining|unfinished|still (?:need|needs|have|has|to|open|pending|left)|next steps?|next up|next prs?|left to do|open (?:items?|work|tasks?)|pending|follow-?ups?|blockers?|not yet|haven't|hasn't|incomplete|uncompleted)\b|\[\s\]/i;
const OPEN_WORK_DONE =
  /\b(?:no (?:remaining|open|pending|further|more)?\s*(?:items?|work|tasks?|steps?|prs?|blockers?|follow-?ups?|issues?)|(?:remaining|blockers?|follow-?ups?|open (?:items?|work|tasks?)):?\s*none|nothing (?:left|remaining|else|blocked|pending|open)|all (?:requested )?(?:items?|steps?|tasks?|prs?)?\s*(?:are\s+|is\s+)?(?:done|complete|completed)|everything (?:requested )?(?:is\s+)?(?:done|complete|completed)|completed all|finished all)\b/i;
const CARRIED_REPLY_OPEN_WORK =
  /^- (?:\(earlier\) )?(?:From last reply:|Verify all multi-step items from the latest request)/i;

const extractOpenWorkFromReply = (reply: string): ReadonlyArray<string> => {
  const clean = reply.replace(/```[\s\S]*?```/g, "\n");
  const segments = clean
    .split(/\n+|(?<=[.!?])\s+/)
    .map((part) =>
      part
        .trim()
        .replace(/^(?:[-*+]\s+)/, "")
        .trim(),
    )
    .filter((part) => part.length > 0);
  const found: string[] = [];
  for (const segment of segments) {
    if (/^\[[xX]\]\s+/.test(segment)) continue;
    if (!OPEN_WORK_CUE.test(segment) || OPEN_WORK_DONE.test(segment)) continue;
    const line = singleLine(segment.replace(/^\[[ xX]\]\s+/, ""), MAX_OPEN_FROM_REPLY_CHARS);
    if (line.length === 0) continue;
    if (found.some((existing) => existing.toLowerCase() === line.toLowerCase())) continue;
    found.push(line);
    if (found.length >= MAX_OPEN_FROM_REPLY) break;
  }
  return found;
};

const isMultiStepRequest = (text: string): boolean => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.filter((line) => /^(?:[-*+]|\d+[.)])\s+\S/.test(line)).length >= 2) return true;
  if ((text.match(/(?:^|\s)\d+[.)]\s+\S/g) ?? []).length >= 2) return true;
  return (
    /\b(?:first|then|next|finally|after that|step \d+)\b/i.test(text) &&
    text.split(/[.!?]\s+/).filter((sentence) => sentence.trim().length > 0).length >= 2
  );
};

const openWorkLines = (
  turns: ReadonlyArray<ThreadTurn>,
  carried: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const last = turns[turns.length - 1];
  const lines: string[] = [];
  if (last && (last.status === "failed" || last.status === "interrupted")) {
    lines.push(
      `- Last turn ${last.status}${last.error ? `: ${singleLine(last.error, 200)}` : ""} (asked: ${singleLine(last.userMessage, 160)})`,
    );
  }
  const lastAssistant = [...turns].reverse().find((t) => t.assistantMessage.trim().length > 0);
  const replyOpenWork = lastAssistant
    ? extractOpenWorkFromReply(`${lastAssistant.assistantMessage}\n${privateNotes(lastAssistant)}`)
    : [];
  for (const item of replyOpenWork) lines.push(`- From last reply: ${item}`);
  const replySaysDone = OPEN_WORK_DONE.test(lastAssistant?.assistantMessage ?? "");
  const latestRequest = findLatestSubstantiveUserRequest(turns);
  if (
    replyOpenWork.length === 0 &&
    latestRequest &&
    isMultiStepRequest(latestRequest.text) &&
    last?.status === "completed" &&
    !replySaysDone
  ) {
    lines.push(
      "- Verify all multi-step items from the latest request and finish any remaining work.",
    );
  }
  const carriedFiltered =
    replySaysDone || replyOpenWork.length > 0
      ? carried.filter((line) => !CARRIED_REPLY_OPEN_WORK.test(line.trim()))
      : carried;
  for (const line of carriedFiltered.slice(0, MAX_CARRIED_OPEN_WORK)) {
    lines.push(line.startsWith("- (earlier)") ? line : `- (earlier) ${line.replace(/^-\s*/, "")}`);
  }
  return lines;
};

const goalLines = (
  turns: ReadonlyArray<ThreadTurn>,
  focus: string | undefined,
  carried: ReadonlyArray<string>,
  goalBudget = MAX_GOAL_CHARS,
): ReadonlyArray<string> => {
  const activeRequestBudget = Math.max(300, Math.min(MAX_ACTIVE_REQUEST_CHARS, goalBudget - 200));
  const lines: string[] = [];
  const seen = new Set<string>();
  let used = 0;
  const append = (candidates: ReadonlyArray<string>) => {
    for (const raw of candidates) {
      const line = raw.trimEnd();
      const key = line.replace(/\s+/g, " ").trim().toLowerCase();
      if (key.length === 0 || seen.has(key)) continue;
      const cost = (lines.length > 0 ? 1 : 0) + line.length;
      if (used + cost > goalBudget) break;
      lines.push(line);
      seen.add(key);
      used += cost;
    }
  };
  const focusLine =
    focus && focus.trim().length > 0 ? `Focus: ${singleLine(focus, 400)}` : undefined;
  if (focusLine) append([focusLine]);
  const carriedGoal = carried
    .map((line) => line.trimEnd())
    .filter((line) => !(focusLine && /^Focus:\s/i.test(line.trim())));
  const latest = findLatestSubstantiveUserRequest(turns);
  if (latest) {
    const earliest = findEarliestSubstantiveUserRequest(turns);
    const label =
      carriedGoal.length === 0 && earliest?.index === latest.index
        ? "Started from"
        : "Latest request";
    append(formatRequestLines(label, latest.text, activeRequestBudget));
    if (earliest && earliest.index !== latest.index) {
      append([`Started from: ${singleLine(earliest.text, MAX_STARTED_FROM_CHARS)}`]);
    }
    append(carriedGoal);
    return lines;
  }
  append(carriedGoal);
  if (carriedGoal.length === 0) {
    const first = findFirstUserTurn(turns);
    if (first && !isTrivialUserMessage(first.userMessage)) {
      append(formatRequestLines("Started from", first.userMessage.trim(), MAX_STARTED_FROM_CHARS));
    }
  }
  return lines;
};

/** A structured handoff built without a model, from turns, the prior handoff, and live state. */
export const buildCompactionSummary = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly focus?: string;
}): string => {
  const { db, thread, focus } = input;
  const turns = currentEpochTurns(thread, input.turns);
  const prior = parseHandoffSections(thread.activeSummary?.trim() ?? "");
  const carried = (heading: string) => prior.get(heading) ?? [];
  const legacy = prior.size === 1 && prior.has("") ? (prior.get("") ?? []).join("\n") : "";
  const live = buildLiveStateSections(db, thread);
  const liveChars = live.reduce((sum, s) => sum + s.length + 2, 0);
  const goalBudget = Math.max(600, Math.min(MAX_GOAL_CHARS, MAX_SUMMARY_CHARS - liveChars - 2_600));

  const content = [
    formatSection(
      HANDOFF_SECTIONS.goal,
      goalLines(turns, focus, carried(HANDOFF_SECTIONS.goal), goalBudget),
    ),
    formatSection(
      HANDOFF_SECTIONS.decisions,
      dedupeNewestFirst(
        [...extractDecisions(turns), ...carried(HANDOFF_SECTIONS.decisions)],
        MAX_DECISIONS,
      ),
    ),
    formatSection(
      HANDOFF_SECTIONS.files,
      dedupeNewestFirst(
        [...extractFilePaths(turns).map((path) => `- ${path}`), ...carried(HANDOFF_SECTIONS.files)],
        MAX_FILES,
      ),
    ),
    formatSection(
      HANDOFF_SECTIONS.openWork,
      openWorkLines(turns, carried(HANDOFF_SECTIONS.openWork)),
    ),
    legacy.length > 0
      ? formatSection("Earlier Handoff", [truncate(legacy, LEGACY_HANDOFF_BUDGET)])
      : "",
  ];
  const head = [formatHandoffHeader(thread), ...content].filter((s) => s.length > 0);
  const fixedChars = [...head, ...live].reduce((sum, s) => sum + s.length + 2, 0);
  const tailBudget = Math.max(200, MAX_SUMMARY_CHARS - fixedChars);
  const tail = formatRecentTail(turns, tailBudget);
  return truncate([...head, tail, ...live].join("\n\n"), MAX_SUMMARY_CHARS);
};
