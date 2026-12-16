import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import type {
  ScuttleSkill,
  SkillInvocationEdge,
  SkillInvocationStat,
  SkillsInvocationReport,
} from "@scuttle/contracts";
import { matchSkillInvocation } from "../SkillService.ts";

const WINDOW_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const INLINE_SKILL_RE = /(?:^|[\s(`])(?:\/(?:scuttle|skuttle):|[/$])([a-z0-9][a-z0-9-]{1,63})\b/gi;
const BOLD_OR_CODE_RE = /(?:\*\*|`)([a-z0-9][a-z0-9-]{1,63})(?:\*\*|`)/gi;
const SKILL_PATH_RE = /skills\/([a-z0-9][a-z0-9-]{1,63})\b/gi;

const stripFrontmatter = (markdown: string): string =>
  markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");

const readSkillBody = (skillPath: string): string => {
  try {
    return stripFrontmatter(NodeFS.readFileSync(skillPath, "utf8"));
  } catch {
    return "";
  }
};

export const extractSkillInvocationEdges = (
  skills: ReadonlyArray<ScuttleSkill>,
): ReadonlyArray<SkillInvocationEdge> => {
  const knownByLower = new Map<string, string>();
  for (const skill of skills) {
    knownByLower.set(skill.id.toLowerCase(), skill.id);
  }

  const edges: SkillInvocationEdge[] = [];
  for (const skill of skills) {
    const body = readSkillBody(skill.path);
    if (body.length === 0) continue;

    const targets = new Set<string>();
    const scan = (pattern: RegExp) => {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null = pattern.exec(body);
      while (match !== null) {
        const candidate = match[1]?.toLowerCase();
        const canonical = candidate !== undefined ? knownByLower.get(candidate) : undefined;
        if (canonical !== undefined && canonical !== skill.id) {
          targets.add(canonical);
        }
        match = pattern.exec(body);
      }
    };

    scan(INLINE_SKILL_RE);
    scan(BOLD_OR_CODE_RE);
    scan(SKILL_PATH_RE);

    for (const to of [...targets].toSorted((a, b) => a.localeCompare(b))) {
      edges.push({ from: skill.id, to });
    }
  }

  return edges;
};

interface TurnRow {
  readonly user_message: string;
  readonly started_at: string;
  readonly duration_ms: number | null;
}

const detectInvokedSkillIds = (
  skills: ReadonlyArray<ScuttleSkill>,
  knownByLower: ReadonlyMap<string, string>,
  message: string,
): ReadonlyArray<string> => {
  const found = new Set<string>();
  const direct = matchSkillInvocation(skills, message);
  if (direct !== null) {
    found.add(direct.skill.id);
  }

  INLINE_SKILL_RE.lastIndex = 0;
  let match: RegExpExecArray | null = INLINE_SKILL_RE.exec(message);
  while (match !== null) {
    const candidate = match[1]?.toLowerCase();
    const canonical = candidate !== undefined ? knownByLower.get(candidate) : undefined;
    if (canonical !== undefined) found.add(canonical);
    match = INLINE_SKILL_RE.exec(message);
  }

  return [...found];
};

const dayIndexFor = (iso: string, windowStartMs: number): number | null => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms < windowStartMs) return null;
  const idx = Math.floor((ms - windowStartMs) / MS_PER_DAY);
  if (idx < 0 || idx >= WINDOW_DAYS) return null;
  return idx;
};

export const buildSkillsInvocationReport = (
  db: Database,
  skills: ReadonlyArray<ScuttleSkill>,
  now: Date = new Date(),
): SkillsInvocationReport => {
  const edges = extractSkillInvocationEdges(skills);
  const invokesMap = new Map<string, string[]>();
  const invokedByMap = new Map<string, string[]>();
  for (const edge of edges) {
    const out = invokesMap.get(edge.from) ?? [];
    out.push(edge.to);
    invokesMap.set(edge.from, out);

    const inc = invokedByMap.get(edge.to) ?? [];
    inc.push(edge.from);
    invokedByMap.set(edge.to, inc);
  }

  const knownByLower = new Map<string, string>();
  for (const skill of skills) {
    knownByLower.set(skill.id.toLowerCase(), skill.id);
  }

  const todayStartUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const windowStartMs = todayStartUtc - (WINDOW_DAYS - 1) * MS_PER_DAY;
  const windowStartIso = new Date(windowStartMs).toISOString();

  let rows: ReadonlyArray<TurnRow> = [];
  try {
    rows = db
      .query<TurnRow, [string]>(
        "SELECT user_message, started_at, duration_ms FROM turns WHERE started_at >= ? ORDER BY started_at ASC",
      )
      .all(windowStartIso);
  } catch {
    rows = [];
  }

  const dailyTotals = Array.from({ length: WINDOW_DAYS }, () => 0);
  const perSkill = new Map<
    string,
    {
      count: number;
      lastInvokedAt: string | null;
      durationSum: number;
      durationCount: number;
      dailyCounts: number[];
    }
  >();

  for (const skill of skills) {
    perSkill.set(skill.id, {
      count: 0,
      lastInvokedAt: null,
      durationSum: 0,
      durationCount: 0,
      dailyCounts: Array.from({ length: WINDOW_DAYS }, () => 0),
    });
  }

  let totalInvocations = 0;
  for (const row of rows) {
    const invokedIds = detectInvokedSkillIds(skills, knownByLower, row.user_message);
    if (invokedIds.length === 0) continue;
    const bucket = dayIndexFor(row.started_at, windowStartMs);

    for (const skillId of invokedIds) {
      const acc = perSkill.get(skillId);
      if (acc === undefined) continue;
      acc.count += 1;
      totalInvocations += 1;
      acc.lastInvokedAt = row.started_at;
      if (row.duration_ms !== null && row.duration_ms >= 0) {
        acc.durationSum += row.duration_ms;
        acc.durationCount += 1;
      }
      if (bucket !== null) {
        acc.dailyCounts[bucket] = (acc.dailyCounts[bucket] ?? 0) + 1;
        dailyTotals[bucket] = (dailyTotals[bucket] ?? 0) + 1;
      }
    }
  }

  const stats: SkillInvocationStat[] = skills
    .map((skill): SkillInvocationStat => {
      const acc = perSkill.get(skill.id)!;
      return {
        skillId: skill.id,
        command: skill.command,
        count: acc.count,
        lastInvokedAt: acc.lastInvokedAt,
        avgDurationMs:
          acc.durationCount > 0 ? Math.round(acc.durationSum / acc.durationCount) : null,
        dailyCounts: acc.dailyCounts,
        invokes: invokesMap.get(skill.id) ?? [],
        invokedBy: invokedByMap.get(skill.id) ?? [],
      };
    })
    .toSorted(
      (a, b) =>
        b.count - a.count ||
        b.invokes.length + b.invokedBy.length - (a.invokes.length + a.invokedBy.length) ||
        a.skillId.localeCompare(b.skillId),
    );

  const activeSkillsCount = stats.filter((s) => s.count > 0).length;
  const topSkillId = stats[0] && stats[0].count > 0 ? stats[0].skillId : null;

  return {
    windowDays: WINDOW_DAYS,
    totalInvocations,
    activeSkillsCount,
    topSkillId,
    totalEdges: edges.length,
    dailyTotals,
    skills: stats,
    edges,
  };
};
