import { createHash } from "node:crypto";
import {
  charsToTokens,
  REPO_CONTEXT_STALE_DAYS,
  type RepoContextFile,
  type RepoContextScanResult,
  type RepoSkillEntry,
} from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { readBoundedText, statRegularFile } from "./boundedRead.ts";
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

export const BODY_CAP_CHARS = 8_000;

const FS_CONCURRENCY = 16;

interface FileStat {
  readonly mtimeMs: number;
  readonly size: number;
}

interface StatedDiscovery {
  readonly canonicalRoot: string;
  readonly rules: ReadonlyArray<DiscoveredRule & FileStat>;
  readonly skills: ReadonlyArray<DiscoveredSkill & FileStat>;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const statDiscovery = async (
  discovery: Discovery,
  canonicalRoot: string,
  deadlineAtMs: number,
): Promise<StatedDiscovery> => {
  const stat = async <T extends { readonly realPath: string }>(item: T) => {
    if (Date.now() >= deadlineAtMs) return null;
    const fileStat = await statRegularFile(item.realPath);
    return fileStat === null ? null : { ...item, ...fileStat };
  };
  const [rules, skills] = await Promise.all([
    mapWithConcurrency(discovery.rules, FS_CONCURRENCY, stat),
    mapWithConcurrency(discovery.skills, FS_CONCURRENCY, stat),
  ]);
  return {
    canonicalRoot,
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

const readTexts = async <T extends { readonly realPath: string }>(
  items: ReadonlyArray<T>,
  canonicalRoot: string,
  deadlineAtMs: number,
) => {
  const read = await mapWithConcurrency(items, FS_CONCURRENCY, async (item) => ({
    item,
    content:
      Date.now() >= deadlineAtMs ? null : await readBoundedText(item.realPath, canonicalRoot),
  }));
  return read.flatMap(({ item, content }) => (content === null ? [] : [{ item, content }]));
};

export interface ScanInput {
  readonly cwd: string;
  readonly headSha: string | undefined;
  readonly stated: StatedDiscovery;
  readonly nowMs: number;
  readonly deadlineAtMs: number;
}

export const buildSnapshot = async (input: ScanInput): Promise<RepoContextSnapshot> => {
  const { cwd, headSha, stated, nowMs, deadlineAtMs } = input;
  const [readableRules, readableSkills] = await Promise.all([
    readTexts(stated.rules, stated.canonicalRoot, deadlineAtMs),
    readTexts(stated.skills, stated.canonicalRoot, deadlineAtMs),
  ]);
  const dates = await mapWithConcurrency(
    [...readableRules, ...readableSkills],
    GIT_DATE_CONCURRENCY,
    ({ item }) =>
      dateFile({ cwd, relPath: item.relPath, mtimeMs: item.mtimeMs, headSha, deadlineAtMs }),
  );
  const ruleDates = dates.slice(0, readableRules.length);
  const skillDates = dates.slice(readableRules.length);
  const rules = readableRules
    .map((entry, i) => buildRule(entry.item, entry.content, ruleDates[i]!, nowMs))
    .toSorted((a, b) => a.relPath.localeCompare(b.relPath));
  const skills = readableSkills
    .map((entry, i) => buildSkill(entry.item, entry.content, skillDates[i]!, nowMs))
    .toSorted((a, b) => a.relPath.localeCompare(b.relPath));
  const bodies = new Map<string, RepoContextBody>(
    readableRules.map(({ item, content }) => [
      item.relPath,
      { text: content.slice(0, BODY_CAP_CHARS), truncated: content.length > BODY_CAP_CHARS },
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
  return { scan, bodies, incomplete: Date.now() >= deadlineAtMs };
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
    incomplete: snapshot.incomplete,
    scan: { ...snapshot.scan, scannedAt: new Date(nowMs).toISOString(), rules, skills },
  };
};

export const inspectCheckout = async (cwd: string, deadlineAtMs: number) => {
  const canonicalRoot = (await NodeFSP.realpath(cwd).catch(() => null)) ?? NodePath.resolve(cwd);
  const [headSha, discovery] = await Promise.all([
    readHeadSha(cwd, deadlineAtMs),
    discoverRepoContext(cwd, { deadlineAtMs, canonicalRoot }),
  ]);
  const stated = await statDiscovery(discovery, canonicalRoot, deadlineAtMs);
  return { headSha, stated, signature: signatureOf(headSha, stated) };
};
