import type { ScuttleSkill, SkillSettings, SkillsInvocationReport } from "@scuttle/contracts";

/** With skills off, Scuttle's built-in ones leave the Skills page; personal and project ones stay. */
export const listedSkills = (
  skills: ReadonlyArray<ScuttleSkill>,
  settings: SkillSettings | null,
): ReadonlyArray<ScuttleSkill> =>
  settings?.enabled === true ? skills : skills.filter((skill) => skill.source !== "vendored");

export type SkillUsage = Pick<SkillsInvocationReport, "windowDays" | "dailyTotals" | "skills">;

export const usageOfSkills = (
  report: SkillsInvocationReport,
  skills: ReadonlyArray<ScuttleSkill>,
): SkillUsage => {
  const listedIds = new Set(skills.map((skill) => skill.id));
  const stats = report.skills
    .filter((stat) => listedIds.has(stat.skillId))
    .map((stat) => ({ ...stat, invokes: stat.invokes.filter((id) => listedIds.has(id)) }));

  return {
    windowDays: report.windowDays,
    dailyTotals: report.dailyTotals.map((_, day) =>
      stats.reduce((total, stat) => total + (stat.dailyCounts[day] ?? 0), 0),
    ),
    skills: stats,
  };
};
