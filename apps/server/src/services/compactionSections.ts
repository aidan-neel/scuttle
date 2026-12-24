import type { Database } from "bun:sqlite";
import { type Agent, isActiveDelegationStatus, type Thread } from "@scuttle/contracts";
import { formatActiveWorkers } from "./agent/activeWorkers.ts";
import { promptIssueTitle } from "./agent/agentIssuePromptText.ts";
import { truncate } from "./agent/agentText.ts";
import { listMemories, readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import {
  formatDelegationMention,
  listAgentWorkIssues,
  listDelegations,
} from "./agent/agentWorkStore.ts";

export const HANDOFF_SECTIONS = {
  goal: "Goal / Focus",
  decisions: "Key Decisions & Rationale",
  files: "Files / State",
  openWork: "Open Work & Blockers",
  tail: "Recent Tail",
} as const;

const LIVE_STATE_BUDGET = 1_100;
const DELEGATIONS_HEADING = "Active & Unnotified Delegations";

export const singleLine = (text: string, maxChars: number): string => {
  const compact = text.trim().replace(/\s+/g, " ");
  return compact.length <= maxChars ? compact : `${compact.slice(0, maxChars - 3)}...`;
};

export const formatSection = (heading: string, lines: ReadonlyArray<string>): string =>
  lines.length === 0 ? "" : [`## ${heading}`, ...lines].join("\n");

/** Keeps whole lines that fit, and a cut first line when none does. */
export const formatSectionWithBudget = (
  heading: string,
  lines: ReadonlyArray<string>,
  maxChars: number,
): string => {
  if (lines.length === 0) return "";
  const title = `## ${heading}`;
  const kept: string[] = [title];
  let used = title.length;
  for (const line of lines) {
    const nextLen = used + 1 + line.length;
    if (nextLen <= maxChars) {
      kept.push(line);
      used = nextLen;
      continue;
    }
    if (kept.length === 1) kept.push(truncate(line, Math.max(40, maxChars - used - 1)));
    break;
  }
  return kept.join("\n");
};

/** Splits a handoff into its `## ` sections. Text before the first heading is keyed "". */
export const parseHandoffSections = (text: string): ReadonlyMap<string, ReadonlyArray<string>> => {
  const sections = new Map<string, string[]>();
  let current = "";
  for (const line of text.split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = heading[1]!;
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (line.trim().length === 0) continue;
    const bucket = sections.get(current) ?? [];
    bucket.push(line);
    sections.set(current, bucket);
  }
  return sections;
};

export const formatHandoffHeader = (thread: Thread): string => {
  const epoch = thread.sessionEpoch ?? 0;
  return [
    `# Session handoff (epoch ${epoch} -> ${epoch + 1})`,
    `Thread: ${singleLine(thread.title, 120)} (${singleLine(thread.projectName, 60)}, branch ${singleLine(thread.branch, 80)}, runtime ${thread.runtime})`,
  ].join("\n");
};

/** Active workers are never cut, since a new session would start a missing one again. */
const delegationsSection = (db: Database, agent: Agent, threadId: string): string => {
  const active = formatActiveWorkers(db, { parentThreadId: threadId, agentId: agent.id });
  const unnotified = listDelegations(db, agent.id, 30)
    .filter((d) => !isActiveDelegationStatus(d.status) && d.parentNotifiedAt === undefined)
    .slice(0, 10)
    .map((d) => {
      const pr = d.prUrl ? ` (${d.prUrl})` : "";
      const summary = d.resultSummary ? ` — ${singleLine(d.resultSummary, 160)}` : "";
      return `- [${d.status}] ${formatDelegationMention(d)}${pr}${summary}`;
    });
  if (active.length === 0)
    return formatSectionWithBudget(DELEGATIONS_HEADING, unnotified, LIVE_STATE_BUDGET);

  const activeSection = formatSection(DELEGATIONS_HEADING, active);
  const kept: string[] = [];
  let used = activeSection.length;
  for (const line of unnotified) {
    used += 1 + line.length;
    if (used > LIVE_STATE_BUDGET) break;
    kept.push(line);
  }
  return [activeSection, ...kept].join("\n");
};

/** Replaces a saved handoff's delegation list, stale by the time its session starts. */
export const withLiveDelegations = (db: Database, thread: Thread, handoff: string): string => {
  const agent = readAgentByPrimaryThreadId(db, thread.id);
  if (!agent) return handoff;
  const saved = handoff
    .split(/\n(?=## )/)
    .filter((section) => section.split("\n", 1)[0]?.trim() !== `## ${DELEGATIONS_HEADING}`)
    .map((section) => section.trimEnd());
  return [...saved, delegationsSection(db, agent, thread.id)].filter(Boolean).join("\n\n");
};

/** Pinned memories, live delegations, and open issues, read fresh so a handoff never invents them. */
export const buildLiveStateSections = (db: Database, thread: Thread): ReadonlyArray<string> => {
  const agent = readAgentByPrimaryThreadId(db, thread.id);
  if (!agent) return [];
  const pinned = listMemories(db, agent.id, 50)
    .filter((m) => m.pinned)
    .slice(0, 6);
  const issues = listAgentWorkIssues(db, agent.id)
    .filter((i) => i.state !== "done" && i.state !== "canceled")
    .slice(0, 10);
  return [
    formatSectionWithBudget(
      "Pinned Memories",
      pinned.map((mem) => `- [${mem.category}] ${mem.title}: ${singleLine(mem.content, 200)}`),
      LIVE_STATE_BUDGET,
    ),
    delegationsSection(db, agent, thread.id),
    formatSectionWithBudget(
      "Open Issues",
      issues.map((issue) => {
        const pr = issue.prUrl ? ` (${issue.prUrl})` : "";
        return `- [${issue.state}] ${issue.key}: ${promptIssueTitle(issue, 160)}${pr}`;
      }),
      LIVE_STATE_BUDGET,
    ),
  ].filter((section) => section.length > 0);
};
