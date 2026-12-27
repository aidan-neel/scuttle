import { describe, expect, test } from "bun:test";
import type { ScuttleSkill, SkillInvocationStat, SkillsInvocationReport } from "@scuttle/contracts";
import { listedSkills, usageOfSkills } from "@/lib/skillListing.ts";

const skill = (id: string, source: ScuttleSkill["source"]): ScuttleSkill => ({
  id,
  command: source === "repo" ? `/repo:${id}` : `/scuttle:${id}`,
  name: id,
  description: `${id} skill`,
  path: `/skills/${id}/SKILL.md`,
  source,
  hidden: false,
});

const GO = skill("go", "vendored");
const NOTES = skill("notes", "personal");
const ARENA_OVERRIDE = { ...skill("arena", "personal"), overridesBuiltIn: true as const };
const DEPLOY = skill("deploy", "repo");
const CATALOG = [ARENA_OVERRIDE, DEPLOY, GO, NOTES];

const ON = { enabled: true, optInPromptResolved: true };
const OFF = { enabled: false, optInPromptResolved: true };

const stat = (
  skillId: string,
  dailyCounts: ReadonlyArray<number>,
  invokes: ReadonlyArray<string>,
): SkillInvocationStat => ({
  skillId,
  command: `/scuttle:${skillId}`,
  count: dailyCounts.reduce((total, count) => total + count, 0),
  lastInvokedAt: null,
  avgDurationMs: null,
  dailyCounts,
  invokes,
  invokedBy: [],
});

const REPORT: SkillsInvocationReport = {
  windowDays: 2,
  totalInvocations: 6,
  activeSkillsCount: 2,
  topSkillId: "go",
  totalEdges: 2,
  dailyTotals: [3, 3],
  skills: [stat("go", [3, 1], ["notes"]), stat("notes", [0, 2], ["go", "arena"])],
  edges: [],
};

describe("listed skills", () => {
  test("leave out only the built-in skills while skills are off", () => {
    expect(listedSkills(CATALOG, OFF)).toEqual([ARENA_OVERRIDE, DEPLOY, NOTES]);
  });

  test("bring the built-in skills back when skills are turned on again", () => {
    expect(listedSkills(CATALOG, ON)).toEqual(CATALOG);
    expect(listedSkills(CATALOG, OFF)).not.toContain(GO);
    expect(listedSkills(CATALOG, ON)).toContain(GO);
  });

  test("leave out the built-in skills until the setting has loaded", () => {
    expect(listedSkills([GO, NOTES], null)).toEqual([NOTES]);
  });
});

describe("usage of listed skills", () => {
  test("counts and links only the listed skills", () => {
    const usage = usageOfSkills(REPORT, listedSkills(CATALOG, OFF));

    expect(usage.skills.map((entry) => [entry.skillId, entry.invokes])).toEqual([
      ["notes", ["arena"]],
    ]);
    expect(usage.dailyTotals).toEqual([0, 2]);
  });

  test("matches the full report when every skill is listed", () => {
    const usage = usageOfSkills(REPORT, listedSkills(CATALOG, ON));

    expect(usage.skills).toEqual(REPORT.skills);
    expect(usage.dailyTotals).toEqual(REPORT.dailyTotals);
  });
});
