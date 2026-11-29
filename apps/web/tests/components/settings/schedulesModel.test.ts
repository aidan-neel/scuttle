import { describe, expect, test } from "bun:test";
import { ModelSelection, type ScheduledTask } from "@scuttle/contracts";
import { ProjectId, ScheduledTaskId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  buildCreateInput,
  buildUpdateInput,
  CRON_PRESETS,
  describeCron,
  draftFromTask,
  emptyDraft,
  formatAgo,
  formatNextRun,
  formatRunDuration,
  formatScheduleSummary,
  fromDateTimeLocal,
  isScheduleFinished,
  isCronShape,
  toDateTimeLocal,
} from "../../../src/components/settings/schedulesModel.ts";

const projectId = Schema.decodeUnknownSync(ProjectId)("project-1");
const NOW_ISO = "2026-11-27T12:00:00.000Z";
const NOW = Date.parse(NOW_ISO);

const task = (overrides: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: Schema.decodeUnknownSync(ScheduledTaskId)("task-1"),
  projectId,
  name: "Nightly deps",
  prompt: "Check for outdated dependencies.",
  timezone: "UTC",
  enabled: true,
  exactTiming: false,
  runCount: 0,
  runtime: "local",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...overrides,
});

describe("CRON_PRESETS", () => {
  test("every preset is a five-field cron that summarizes back to its own label", () => {
    expect(CRON_PRESETS.map((preset) => preset.cron)).toEqual([
      "*/15 * * * *",
      "0 * * * *",
      "0 9 * * *",
      "0 9 * * 1-5",
      "0 9 * * 1",
    ]);
    for (const preset of CRON_PRESETS) {
      expect(isCronShape(preset.cron)).toBe(true);
      expect(describeCron(preset.cron)).toBe(preset.label);
    }
  });
});

describe("formatScheduleSummary", () => {
  test("describes common recurring shapes in plain words", () => {
    expect(formatScheduleSummary(task({ cronExpression: "*/5 * * * *" }))).toBe("Every 5 minutes");
    expect(formatScheduleSummary(task({ cronExpression: "30 * * * *" }))).toBe("Hourly at :30");
    expect(formatScheduleSummary(task({ cronExpression: "0 */6 * * *" }))).toBe("Every 6 hours");
    expect(formatScheduleSummary(task({ cronExpression: "15 18 * * 5" }))).toBe(
      "Weekly Friday 18:15",
    );
    expect(formatScheduleSummary(task({ cronExpression: "0 7 1 * *" }))).toBe(
      "Monthly on day 1 at 7:00",
    );
  });

  test("falls back to the raw expression when the shape is unusual", () => {
    expect(formatScheduleSummary(task({ cronExpression: "0  9 1,15 * *" }))).toBe(
      "Cron 0 9 1,15 * *",
    );
  });

  test("formats a one-shot run in the task's own timezone", () => {
    const once = task({ runAt: "2026-11-28T14:05:00.000Z", timezone: "America/New_York" });
    expect(formatScheduleSummary(once)).toBe("Once · Nov 28, 9:05");
    expect(formatScheduleSummary(task({ runAt: "2026-11-28T00:00:00.000Z" }))).toBe(
      "Once · Nov 28, 0:00",
    );
  });

  test("reports a task with neither cron nor run time", () => {
    expect(formatScheduleSummary(task())).toBe("No schedule");
  });
});

describe("formatNextRun", () => {
  const at = (ms: number) => new Date(NOW + ms).toISOString();

  test("counts down in the largest whole unit", () => {
    const options = { enabled: true, now: NOW };
    expect(formatNextRun(at(30_000), options)).toBe("in <1m");
    expect(formatNextRun(at(14 * 60_000 + 59_000), options)).toBe("in 14m");
    expect(formatNextRun(at(2 * 3_600_000 + 10 * 60_000), options)).toBe("in 2h");
    expect(formatNextRun(at(3 * 86_400_000), options)).toBe("in 3d");
  });

  test("says Paused for a disabled task even when a run is pending", () => {
    expect(formatNextRun(at(60_000), { enabled: false, now: NOW })).toBe("Paused");
  });

  test("handles overdue and missing run times", () => {
    expect(formatNextRun(at(-1_000), { enabled: true, now: NOW })).toBe("Due now");
    expect(formatNextRun(undefined, { enabled: true, now: NOW })).toBe("Not scheduled");
  });
});

describe("isScheduleFinished", () => {
  test("a fired one-shot or exhausted cron is finished, a paused cron is not", () => {
    expect(isScheduleFinished(task({ runAt: NOW_ISO, enabled: false, runCount: 1 }))).toBe(true);
    const exhausted = { cronExpression: "0 9 * * *", maxIterations: 3, runCount: 3 };
    expect(isScheduleFinished(task({ ...exhausted, enabled: false }))).toBe(true);
    expect(
      isScheduleFinished(task({ cronExpression: "0 9 * * *", enabled: false, runCount: 2 })),
    ).toBe(false);
    expect(isScheduleFinished(task({ runAt: NOW_ISO, enabled: true }))).toBe(false);
  });
});

describe("run history formatting", () => {
  test("formats elapsed time and run duration", () => {
    expect(formatAgo(new Date(NOW - 10_000).toISOString(), NOW)).toBe("just now");
    expect(formatAgo(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe("3h ago");
    expect(formatRunDuration("2026-11-27T12:00:00Z", "2026-11-27T12:00:42Z")).toBe("42s");
    expect(formatRunDuration("2026-11-27T12:00:00Z", "2026-11-27T12:03:10Z")).toBe("3m 10s");
  });
});

describe("schedule drafts", () => {
  test("datetime-local values round trip through local wall time", () => {
    const iso = fromDateTimeLocal("2026-12-01T09:30");
    expect(iso).not.toBeNull();
    expect(toDateTimeLocal(iso ?? "")).toBe("2026-12-01T09:30");
    expect(fromDateTimeLocal("")).toBeNull();
  });

  test("builds a recurring create input with the browser timezone", () => {
    const draft = { ...emptyDraft(projectId), name: " Triage ", prompt: "Sort new issues." };
    const result = buildCreateInput({ ...draft, cron: " 0  9 * * 1-5 " }, "Europe/Berlin", NOW);
    expect(result).toEqual({
      ok: true,
      input: {
        projectId,
        name: "Triage",
        prompt: "Sort new issues.",
        timezone: "Europe/Berlin",
        exactTiming: false,
        runtime: "local",
        cronExpression: "0 9 * * 1-5",
      },
    });
  });

  test("rejects malformed cron, past one-shots, and missing fields", () => {
    const base = { ...emptyDraft(projectId), name: "A", prompt: "B" };
    expect(buildCreateInput({ ...base, cron: "0 9 * *" }, "UTC", NOW).ok).toBe(false);
    expect(buildCreateInput({ ...base, name: " " }, "UTC", NOW).ok).toBe(false);
    expect(buildCreateInput({ ...base, projectId: null }, "UTC", NOW).ok).toBe(false);
    const past = { ...base, kind: "once" as const, runAtLocal: "2020-01-01T09:00" };
    expect(buildCreateInput(past, "UTC", NOW)).toEqual({
      ok: false,
      message: "Pick a time in the future.",
    });
  });

  test("switching an existing task to one-shot clears its cron and model override", () => {
    const modelSelection = Schema.decodeUnknownSync(ModelSelection)({
      providerId: "claude",
      providerKind: "claude",
      model: "sonnet",
    });
    const original = task({ cronExpression: "0 9 * * *", modelSelection });
    const draft = {
      ...draftFromTask(original),
      kind: "once" as const,
      runAtLocal: toDateTimeLocal(new Date(NOW + 86_400_000).toISOString()),
      modelSelection: null,
    };
    const result = buildUpdateInput(draft, original, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.cronExpression).toBeNull();
    expect(result.input.modelSelection).toBeNull();
    expect(typeof result.input.runAt).toBe("string");
  });

  test("editing a finished one-shot without touching its time is allowed", () => {
    const original = task({ runAt: "2020-01-01T09:00:00.000Z" });
    const result = buildUpdateInput({ ...draftFromTask(original), name: "Renamed" }, original, NOW);
    expect(result.ok).toBe(true);
  });
});
