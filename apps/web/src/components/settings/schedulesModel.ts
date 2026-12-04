import { checkCronExpression } from "@scuttle/shared/cron";
import { omitUndefined } from "@scuttle/shared/object";
import type {
  CreateScheduledTaskInput,
  ModelSelection,
  ScheduledTask,
  ThreadRuntime,
  UpdateScheduledTaskInput,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

interface CronPreset {
  readonly label: string;
  readonly cron: string;
}

export const CRON_PRESETS: ReadonlyArray<CronPreset> = [
  { label: "Every 15 minutes", cron: "*/15 * * * *" },
  { label: "Every hour", cron: "0 * * * *" },
  { label: "Daily at 9:00", cron: "0 9 * * *" },
  { label: "Weekdays at 9:00", cron: "0 9 * * 1-5" },
  { label: "Weekly Monday 9:00", cron: "0 9 * * 1" },
];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const INTEGER = /^\d+$/u;
const STEP = /^\*\/(\d+)$/u;

export const splitCron = (expression: string): ReadonlyArray<string> =>
  expression.trim().split(/\s+/u).filter(Boolean);

const normalizeCron = (expression: string) => splitCron(expression).join(" ");

const clock = (hour: string, minute: string) => `${Number(hour)}:${minute.padStart(2, "0")}`;

const summarizeFields = (fields: ReadonlyArray<string>): string => {
  const [minute = "", hour = "", dayOfMonth = "", month = "", dayOfWeek = ""] = fields;
  const everyDay = dayOfMonth === "*" && month === "*";
  const minuteStep = STEP.exec(minute)?.[1];
  const hourStep = STEP.exec(hour)?.[1];

  if (everyDay && dayOfWeek === "*" && hour === "*") {
    if (minute === "*" || minuteStep === "1") return "Every minute";
    if (minuteStep !== undefined) return `Every ${Number(minuteStep)} minutes`;
    if (minute === "0") return "Every hour";
    if (INTEGER.test(minute)) return `Hourly at :${minute.padStart(2, "0")}`;
  }
  if (everyDay && dayOfWeek === "*" && hourStep !== undefined && INTEGER.test(minute)) {
    const base = hourStep === "1" ? "Every hour" : `Every ${Number(hourStep)} hours`;
    return minute === "0" ? base : `${base} at :${minute.padStart(2, "0")}`;
  }
  if (INTEGER.test(minute) && INTEGER.test(hour)) {
    const at = clock(hour, minute);
    if (everyDay && dayOfWeek === "*") return `Daily at ${at}`;
    if (everyDay && dayOfWeek === "1-5") return `Weekdays at ${at}`;
    if (everyDay && INTEGER.test(dayOfWeek)) {
      const day = WEEKDAYS[Number(dayOfWeek) % 7];
      if (day !== undefined) return `Weekly ${day} ${at}`;
    }
    if (INTEGER.test(dayOfMonth) && month === "*" && dayOfWeek === "*") {
      return `Monthly on day ${Number(dayOfMonth)} at ${at}`;
    }
  }
  return `Cron ${fields.join(" ")}`;
};

export type CronHint =
  | { readonly kind: "valid"; readonly summary: string }
  | { readonly kind: "invalid"; readonly message: string };

export const checkCron = (expression: string): CronHint => {
  const checked = checkCronExpression(normalizeCron(expression));
  if (!checked.ok) return { kind: "invalid", message: checked.message };

  return { kind: "valid", summary: summarizeFields(splitCron(checked.cron.expanded)) };
};

export const describeCron = (expression: string): string => {
  const hint = checkCron(expression);

  return hint.kind === "valid" ? hint.summary : hint.message;
};

const formatInstant = (iso: string, timeZone: string): string => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("month")} ${part("day")}, ${clock(part("hour"), part("minute"))}`;
};

export const formatScheduleSummary = (
  task: Pick<ScheduledTask, "cronExpression" | "runAt" | "timezone">,
): string => {
  if (task.cronExpression !== undefined) return describeCron(task.cronExpression);
  if (task.runAt !== undefined) return `Once · ${formatInstant(task.runAt, task.timezone)}`;
  return "No schedule";
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const compactSpan = (ms: number): string => {
  if (ms < MINUTE) return "<1m";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`;
  return `${Math.floor(ms / DAY)}d`;
};

export const formatNextRun = (
  iso: string | undefined,
  options: { readonly enabled: boolean; readonly now: number },
): string => {
  if (!options.enabled) return "Paused";
  if (iso === undefined) return "Not scheduled";
  const remaining = Date.parse(iso) - options.now;
  if (Number.isNaN(remaining)) return "Not scheduled";
  return remaining <= 0 ? "Due now" : `in ${compactSpan(remaining)}`;
};

export const isScheduleFinished = (
  task: Pick<ScheduledTask, "enabled" | "runCount" | "cronExpression" | "maxIterations">,
): boolean =>
  !task.enabled &&
  task.runCount > 0 &&
  (task.cronExpression === undefined ||
    (task.maxIterations !== undefined && task.runCount >= task.maxIterations));

export const formatAgo = (iso: string, now: number): string => {
  const elapsed = now - Date.parse(iso);
  if (Number.isNaN(elapsed)) return "";
  return elapsed < MINUTE ? "just now" : `${compactSpan(elapsed)} ago`;
};

export const formatRunDuration = (startedAt: string, completedAt: string): string => {
  const seconds = Math.max(0, Math.round((Date.parse(completedAt) - Date.parse(startedAt)) / 1000));
  if (Number.isNaN(seconds)) return "";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${seconds % 60}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};

const pad = (value: number) => String(value).padStart(2, "0");

export const toDateTimeLocal = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const fromDateTimeLocal = (value: string): string | null => {
  if (value.length === 0) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export type ScheduleKind = "recurring" | "once";

export interface ScheduleDraft {
  readonly name: string;
  readonly projectId: ProjectId | null;
  readonly kind: ScheduleKind;
  readonly cron: string;
  readonly runAtLocal: string;
  readonly prompt: string;
  readonly runtime: ThreadRuntime;
  readonly modelSelection: ModelSelection | null;
  readonly exactTiming: boolean;
}

export const emptyDraft = (projectId: ProjectId | null): ScheduleDraft => ({
  name: "",
  projectId,
  kind: "recurring",
  cron: CRON_PRESETS[2]?.cron ?? "0 9 * * *",
  runAtLocal: "",
  prompt: "",
  runtime: "local",
  modelSelection: null,
  exactTiming: false,
});

export const draftFromTask = (task: ScheduledTask): ScheduleDraft => ({
  name: task.name,
  projectId: task.projectId,
  kind: task.cronExpression === undefined && task.runAt !== undefined ? "once" : "recurring",
  cron: task.cronExpression ?? emptyDraft(null).cron,
  runAtLocal: task.runAt === undefined ? "" : toDateTimeLocal(task.runAt),
  prompt: task.prompt,
  runtime: task.runtime,
  modelSelection: task.modelSelection ?? null,
  exactTiming: task.exactTiming,
});

type Timing =
  | { readonly ok: true; readonly cronExpression: string | null; readonly runAt: string | null }
  | { readonly ok: false; readonly message: string };

const resolveTiming = (draft: ScheduleDraft, earliest: number | null): Timing => {
  if (draft.kind === "recurring") {
    const cron = normalizeCron(draft.cron);
    const hint = checkCron(cron);
    return hint.kind === "valid"
      ? { ok: true, cronExpression: cron, runAt: null }
      : { ok: false, message: hint.message };
  }
  const runAt = fromDateTimeLocal(draft.runAtLocal);
  if (runAt === null) return { ok: false, message: "Pick a date and time to run." };
  if (earliest !== null && Date.parse(runAt) <= earliest) {
    return { ok: false, message: "Pick a time in the future." };
  }
  return { ok: true, cronExpression: null, runAt };
};

export type DraftResult<Input> =
  | { readonly ok: true; readonly input: Input }
  | { readonly ok: false; readonly message: string };

export const isNameMissing = (draft: ScheduleDraft) => draft.name.trim().length === 0;

const checkText = (draft: ScheduleDraft): string | null => {
  if (isNameMissing(draft)) return "Give the schedule a name.";
  if (draft.prompt.trim().length === 0) return "Write the prompt to run.";
  return null;
};

export const buildCreateInput = (
  draft: ScheduleDraft,
  timezone: string,
  now: number,
): DraftResult<CreateScheduledTaskInput> => {
  const textError = checkText(draft);
  if (textError !== null) return { ok: false, message: textError };
  if (draft.projectId === null) return { ok: false, message: "Pick a project." };
  const timing = resolveTiming(draft, now);
  if (!timing.ok) return timing;
  return {
    ok: true,
    input: {
      projectId: draft.projectId,
      name: draft.name.trim(),
      prompt: draft.prompt.trim(),
      timezone,
      exactTiming: draft.exactTiming,
      runtime: draft.runtime,
      ...omitUndefined({
        cronExpression: timing.cronExpression ?? undefined,
        runAt: timing.runAt ?? undefined,
        modelSelection: draft.modelSelection ?? undefined,
      }),
    },
  };
};

export const buildUpdateInput = (
  draft: ScheduleDraft,
  original: ScheduledTask,
  now: number,
): DraftResult<UpdateScheduledTaskInput> => {
  const textError = checkText(draft);
  if (textError !== null) return { ok: false, message: textError };
  const unchangedOnce =
    draft.kind === "once" &&
    original.runAt !== undefined &&
    draft.runAtLocal === toDateTimeLocal(original.runAt);
  const timing = resolveTiming(draft, unchangedOnce ? null : now);
  if (!timing.ok) return timing;
  return {
    ok: true,
    input: {
      name: draft.name.trim(),
      prompt: draft.prompt.trim(),
      cronExpression: timing.cronExpression,
      runAt: timing.runAt,
      exactTiming: draft.exactTiming,
      runtime: draft.runtime,
      modelSelection: draft.modelSelection,
    },
  };
};
