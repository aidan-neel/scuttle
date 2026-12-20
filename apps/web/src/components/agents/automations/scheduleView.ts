import type { Automation, ScheduledTaskRun } from "@scuttle/contracts";
import { automationCron, computeNextCronRun } from "@scuttle/shared/nextCronRun";

export const sourceText = (config: Automation) =>
  [config.scuttle && "Scuttle", config.github && "GitHub"].filter(Boolean).join(" and ");
export const cadenceText = (c: Automation["cadence"]) =>
  c.kind === "interval" ? `Every ${c.hours} hours` : c.expression;
export const hourText = (value: number) => String(value % 24).padStart(2, "0") + ":00";
export const localTime = (date: Date, timeZone: string, zone = false) =>
  date.toLocaleTimeString("en-US", {
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    ...(zone ? { timeZoneName: "short" } : {}),
  });
export const dayText = (date: Date, timeZone: string, now: Date) => {
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });
  if (fmt(date) === fmt(now)) return "Today";
  if (fmt(date) === fmt(new Date(now.getTime() + 86400000))) return "Tomorrow";
  return date.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" });
};
export function preview(config: Automation, timezone: string, now: Date) {
  try {
    if (config.start >= config.end) throw new Error("End time must follow start time.");
    const cron = automationCron(config);
    const runs: Date[] = [];
    for (let i = 0; i < 3; i++)
      runs.push(computeNextCronRun(cron, runs.at(-1) ?? now, { timezone }));
    return { cron, runs, error: null };
  } catch (e) {
    return { cron: "", runs: [], error: e instanceof Error ? e.message : "Invalid schedule." };
  }
}
export function metrics(run: ScheduledTaskRun) {
  const issues = run.triage?.issues ?? [];
  const prs = [
    ...new Set(issues.flatMap((i) => (i.outcome?.kind === "fixed" ? [i.outcome.pr] : []))),
  ];
  const seconds = run.completedAt
    ? Math.max(0, Math.floor((Date.parse(run.completedAt) - Date.parse(run.startedAt)) / 1000))
    : null;
  return {
    prs,
    scanned: run.triage?.scanned ?? "—",
    triaged: issues.filter((i) => i.outcome !== null).length,
    failed: issues.filter((i) => i.outcome?.kind === "failed").length,
    duration:
      seconds === null
        ? "Running"
        : Math.floor(seconds / 60) + "m " + String(seconds % 60).padStart(2, "0") + "s",
    cost: run.costUsd === undefined ? "—" : "$" + run.costUsd.toFixed(2),
  };
}
export const prNumber = (url: string) => "#" + url.split("/").filter(Boolean).at(-1);
