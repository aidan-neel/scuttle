import { createHash } from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import {
  charsToTokens,
  REPO_CONTEXT_STALE_DAYS,
  type RepoContextFile,
  type RepoContextScanResult,
  type RepoSkillEntry,
} from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import {
  frontmatterBoolean,
  frontmatterList,
  frontmatterString,
  parseFrontmatter,
  parseSkillFrontmatter,
} from "./frontmatter.ts";
import { formatSkillIndexLine } from "./formatRepoContext.ts";
import {
  ageInDays,
  dateFile,
  type FileDate,
  GIT_DATE_CONCURRENCY,
  mapWithConcurrency,
  readHeadSha,
} from "./gitDate.ts";
import {
  discoverRepoContext,
  type Discovery,
  type DiscoveredRule,
  type DiscoveredSkill,
} from "./scanDiscovery.ts";
import type { RepoContextBody, RepoContextSnapshot } from "./snapshot.ts";

export const MAX_CONTEXT_FILE_BYTES = 512 * 1024;
export const BODY_CAP_CHARS = 8_000;

interface FileStat {
  readonly mtimeMs: number;
  readonly size: number;
}

interface StatedDiscovery {
  readonly rules: ReadonlyArray<DiscoveredRule & FileStat>;
  readonly skills: ReadonlyArray<DiscoveredSkill & FileStat>;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const statFile = async (absPath: string): Promise<FileStat | null> => {
  const stat = await NodeFSP.lstat(absPath).catch(() => null);
  if (stat === null || !stat.isFile() || stat.size > MAX_CONTEXT_FILE_BYTES) return null;
  return { mtimeMs: stat.mtimeMs, size: stat.size };
};

const statDiscovery = async (discovery: Discovery): Promise<StatedDiscovery> => {
  const stat = <T extends { readonly absPath: string }>(item: T) =>
    statFile(item.absPath).then((fileStat) =>
      fileStat === null ? null : { ...item, ...fileStat },
    );
  const [rules, skills] = await Promise.all([
    mapWithConcurrency(discovery.rules, 16, stat),
    mapWithConcurrency(discovery.skills, 16, stat),
  ]);
  return {
    rules: rules.filter((item) => item !== null),
    skills: skills.filter((item) => item !== null),
  };
};

export const signatureOf = (headSha: string | undefined, stated: StatedDiscovery): string =>
  [
    headSha ?? "no-head",
    ...[...stated.rules, ...stated.skills].map(
      (item) => `${item.relPath}:${item.mtimeMs}:${item.size}`,
    ),
  ].join("\n");

const dateAges = (date: Pick<FileDate, "lastModifiedIso">, nowMs: number) => {
  const ageDays = ageInDays(date.lastModifiedIso, nowMs);
  return { ageDays, stale: ageDays >= REPO_CONTEXT_STALE_DAYS };
};

const buildRule = (
  item: DiscoveredRule,
  content: string,
  date: FileDate,
  nowMs: number,
): RepoContextFile => {
  const fields = item.kind.endsWith("_rule") ? parseFrontmatter(content) : {};
  const globs = [...frontmatterList(fields, "globs"), ...frontmatterList(fields, "paths")];
  return {
    relPath: item.relPath,
    kind: item.kind,
    scopeDir: item.scopeDir,
    sha256: sha256(content),
    lastModifiedIso: date.lastModifiedIso,
    ...omitUndefined({
      lastCommitSha: date.lastCommitSha,
      alwaysApply: frontmatterBoolean(fields, "alwaysApply"),
      description: frontmatterString(fields, "description"),
      globs: globs.length > 0 ? globs : undefined,
    }),
    ...dateAges(date, nowMs),
    tokenEstimate: charsToTokens(content.length),
  };
};

const buildSkill = (
  item: DiscoveredSkill,
  content: string,
  date: FileDate,
  nowMs: number,
): RepoSkillEntry => {
  const meta = parseSkillFrontmatter(content, item.id);
  return {
    id: item.id,
    name: meta.name,
    description: meta.description,
    relPath: item.relPath,
    absPath: item.absPath,
    source: "repo",
    sha256: sha256(content),
    lastModifiedIso: date.lastModifiedIso,
    ...omitUndefined({ lastCommitSha: date.lastCommitSha }),
    ...dateAges(date, nowMs),
  };
};

const fingerprintOf = (
  rules: ReadonlyArray<RepoContextFile>,
  skills: ReadonlyArray<RepoSkillEntry>,
): string => {
  const lines = [
    ...rules.map((r) => `rule|${r.kind}|${r.relPath}|${r.sha256}|${r.lastModifiedIso}`),
    ...skills.map((s) => `skill|${s.relPath}|${s.sha256}|${s.lastModifiedIso}`),
  ];
  return sha256(lines.join("\n")).slice(0, 16);
};

const readTexts = <T extends { readonly absPath: string }>(items: ReadonlyArray<T>) =>
  mapWithConcurrency(items, 16, async (item) => ({
    item,
    content: await NodeFSP.readFile(item.absPath, "utf8").catch(() => null),
  }));

export interface ScanInput {
  readonly cwd: string;
  readonly headSha: string | undefined;
  readonly stated: StatedDiscovery;
  readonly nowMs: number;
}

export const buildSnapshot = async (input: ScanInput): Promise<RepoContextSnapshot> => {
  const { cwd, headSha, stated, nowMs } = input;
  const inGit = headSha !== undefined;
  const dated = <T extends { readonly relPath: string; readonly mtimeMs: number }>(item: T) =>
    dateFile({ cwd, relPath: item.relPath, mtimeMs: item.mtimeMs, inGit });
  const [ruleTexts, skillTexts] = await Promise.all([
    readTexts(stated.rules),
    readTexts(stated.skills),
  ]);
  const readableRules = ruleTexts.filter((entry) => entry.content !== null);
  const readableSkills = skillTexts.filter((entry) => entry.content !== null);
  const [ruleDates, skillDates] = await Promise.all([
    mapWithConcurrency(readableRules, GIT_DATE_CONCURRENCY, (entry) => dated(entry.item)),
    mapWithConcurrency(readableSkills, GIT_DATE_CONCURRENCY, (entry) => dated(entry.item)),
  ]);
  const rules = readableRules
    .map((entry, i) => buildRule(entry.item, entry.content!, ruleDates[i]!, nowMs))
    .toSorted((a, b) => a.relPath.localeCompare(b.relPath));
  const skills = readableSkills
    .map((entry, i) => buildSkill(entry.item, entry.content!, skillDates[i]!, nowMs))
    .toSorted((a, b) => a.relPath.localeCompare(b.relPath));
  const bodies = new Map<string, RepoContextBody>(
    readableRules.map(({ item, content }) => [
      item.relPath,
      { text: content!.slice(0, BODY_CAP_CHARS), truncated: content!.length > BODY_CAP_CHARS },
    ]),
  );
  const scan: RepoContextScanResult = {
    cwd,
    ...omitUndefined({ headSha }),
    scannedAt: new Date(nowMs).toISOString(),
    fingerprint: fingerprintOf(rules, skills),
    rules,
    skills,
    totalRuleTokens: rules.reduce((sum, rule) => sum + rule.tokenEstimate, 0),
    totalSkillIndexTokens: skills.reduce(
      (sum, skill) => sum + charsToTokens(formatSkillIndexLine(skill).length),
      0,
    ),
  };
  return { scan, bodies };
};

const reageItems = <T extends { readonly lastModifiedIso: string; readonly ageDays: number }>(
  items: ReadonlyArray<T>,
  nowMs: number,
): ReadonlyArray<T> =>
  items.every((item) => ageInDays(item.lastModifiedIso, nowMs) === item.ageDays)
    ? items
    : items.map((item) => ({ ...item, ...dateAges(item, nowMs) }));

export const reageSnapshot = (
  snapshot: RepoContextSnapshot,
  nowMs: number,
): RepoContextSnapshot => {
  const rules = reageItems(snapshot.scan.rules, nowMs);
  const skills = reageItems(snapshot.scan.skills, nowMs);
  if (rules === snapshot.scan.rules && skills === snapshot.scan.skills) return snapshot;
  return {
    bodies: snapshot.bodies,
    scan: { ...snapshot.scan, scannedAt: new Date(nowMs).toISOString(), rules, skills },
  };
};

export const inspectCheckout = async (cwd: string) => {
  const [headSha, discovery] = await Promise.all([readHeadSha(cwd), discoverRepoContext(cwd)]);
  const stated = await statDiscovery(discovery);
  return { headSha, stated, signature: signatureOf(headSha, stated) };
};
