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

export const MAX_SUMMARY_CHARS = 8_000;
const MAX_TAIL_TURNS = 12;
const MAX_DECISIONS = 8;
const MAX_FILES = 16;
const MAX_CARRIED_OPEN_WORK = 4;
const LEGACY_HANDOFF_BUDGET = 1_200;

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
        turn.assistantMessage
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
  if (turn.activities.length > 0) {
    lines.push(
      `  Tools: ${turn.activities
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
  for (const line of carried.slice(0, MAX_CARRIED_OPEN_WORK)) {
    lines.push(line.startsWith("- (earlier)") ? line : `- (earlier) ${line.replace(/^-\s*/, "")}`);
  }
  return lines;
};

const goalLines = (
  turns: ReadonlyArray<ThreadTurn>,
  focus: string | undefined,
  carried: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (focus && focus.trim().length > 0) return [`Focus: ${singleLine(focus, 400)}`];
  if (carried.length > 0) return carried.slice(0, 3);
  const first = turns.find((t) => t.userMessage.trim().length > 0);
  return first ? [`Started from: ${singleLine(first.userMessage, 300)}`] : [];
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

  const content = [
    formatSection(HANDOFF_SECTIONS.goal, goalLines(turns, focus, carried(HANDOFF_SECTIONS.goal))),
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
  const live = buildLiveStateSections(db, thread);
  const fixedChars = [...head, ...live].reduce((sum, s) => sum + s.length + 2, 0);
  const tail = formatRecentTail(turns, Math.max(800, MAX_SUMMARY_CHARS - fixedChars));
  return truncate([...head, tail, ...live].join("\n\n"), MAX_SUMMARY_CHARS);
};
