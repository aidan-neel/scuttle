import { CronParseError, type ParsedCronExpression, parseCronExpression } from "./cron.ts";

interface WindowSchedule {
  readonly start: number;
  readonly end: number;
  readonly cadence: { kind: "interval"; hours: number } | { kind: "cron"; expression: string };
}

export const automationCron = ({ start, end, cadence }: WindowSchedule) => {
  const allowed = Array.from({ length: end - start }, (_, i) => start + i);
  if (cadence.kind === "interval")
    return "0 " + allowed.filter((_, i) => i % cadence.hours === 0).join(",") + " * * *";
  const parsed = parseCronExpression(cadence.expression);
  const hours = allowed.filter((hour) => parsed.hour.valueSet.has(hour));
  if (!hours.length) throw new CronParseError("Cron has no runs inside active hours.");
  const fields = parsed.expanded.split(/\s+/);
  fields[1] = hours.join(",");
  return fields.join(" ");
};

interface ComputeNextCronRunOptions {
  readonly exactTiming?: boolean;
  readonly seedKey?: string;
  readonly timezone?: string;
}

const daysInUtcMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const matchesCronDay = (parsed: ParsedCronExpression, day: number, dow: number): boolean => {
  const domMatch = parsed.dayOfMonth.valueSet.has(day);
  const dowMatch = parsed.dayOfWeek.valueSet.has(dow);
  if (!parsed.dayOfMonth.isWildcard && !parsed.dayOfWeek.isWildcard) {
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
};

const computeJitterMs = (expr: string, opts?: ComputeNextCronRunOptions): number => {
  if (opts?.exactTiming !== false) return 0;
  const seed = `${opts.seedKey ?? expr}\0${expr}`;
  let hash = 2_166_136_261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  return ((hash >>> 0) % 46) * 1000;
};

const computeNextUtc = (parsed: ParsedCronExpression, startMs: number, maxMs: number): number => {
  const start = new Date(startMs);
  let year = start.getUTCFullYear();
  let month = start.getUTCMonth() + 1;
  let day = start.getUTCDate();
  let hour = start.getUTCHours();
  let minute = start.getUTCMinutes();

  const advanceMonth = () => {
    const nextMonth = parsed.month.values.find((m) => m > month);
    if (nextMonth !== undefined) {
      month = nextMonth;
    } else {
      year += 1;
      month = parsed.month.values[0]!;
    }
    day = 1;
    hour = 0;
    minute = 0;
  };

  const advanceDay = () => {
    day += 1;
    hour = 0;
    minute = 0;
    if (day > daysInUtcMonth(year, month)) {
      month += 1;
      day = 1;
      if (month > 12) {
        year += 1;
        month = 1;
      }
    }
  };

  while (Date.UTC(year, month - 1, day, hour, minute) <= maxMs) {
    if (!parsed.month.valueSet.has(month)) {
      advanceMonth();
      continue;
    }
    if (day > daysInUtcMonth(year, month)) {
      month += 1;
      day = 1;
      hour = 0;
      minute = 0;
      if (month > 12) {
        year += 1;
        month = 1;
      }
      continue;
    }

    const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (!matchesCronDay(parsed, day, dow)) {
      advanceDay();
      continue;
    }

    const nextHour = parsed.hour.values.find((h) => h >= hour);
    if (nextHour === undefined) {
      advanceDay();
      continue;
    }
    if (nextHour > hour) {
      hour = nextHour;
      minute = 0;
    }

    const nextMinute = parsed.minute.values.find((m) => m >= minute);
    if (nextMinute === undefined) {
      hour += 1;
      minute = 0;
      if (hour >= 24) advanceDay();
      continue;
    }

    const candidateMs = Date.UTC(year, month - 1, day, hour, nextMinute);
    if (candidateMs > maxMs) break;
    return candidateMs;
  }

  throw new CronParseError(
    `Cron expression "${parsed.source}" has no matching date within 4 years.`,
  );
};

const WEEKDAY_SHORT: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const readZonedParts = (formatter: Intl.DateTimeFormat, ms: number) => {
  const parts = formatter.formatToParts(new Date(ms));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let dow = 0;
  for (const part of parts) {
    if (part.type === "year") year = Number.parseInt(part.value, 10);
    else if (part.type === "month") month = Number.parseInt(part.value, 10);
    else if (part.type === "day") day = Number.parseInt(part.value, 10);
    else if (part.type === "hour") hour = Number.parseInt(part.value, 10) % 24;
    else if (part.type === "minute") minute = Number.parseInt(part.value, 10);
    else if (part.type === "weekday") dow = WEEKDAY_SHORT[part.value] ?? 0;
  }
  return { year, month, day, hour, minute, dow };
};

const computeNextZoned = (
  parsed: ParsedCronExpression,
  startMs: number,
  maxMs: number,
  timezone: string,
): number => {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
      hourCycle: "h23",
    });
  } catch {
    throw new CronParseError(`Invalid timezone "${timezone}".`);
  }

  let cursorMs = startMs;
  while (cursorMs <= maxMs) {
    const z = readZonedParts(formatter, cursorMs);
    if (!parsed.month.valueSet.has(z.month)) {
      cursorMs += (z.day <= 25 ? 24 : 1) * 3_600_000;
      continue;
    }
    if (!matchesCronDay(parsed, z.day, z.dow)) {
      cursorMs += (z.hour < 10 ? 12 : 1) * 3_600_000;
      continue;
    }
    if (!parsed.hour.valueSet.has(z.hour)) {
      cursorMs += (z.minute > 0 ? 60 - z.minute : 60) * 60_000;
      continue;
    }
    if (!parsed.minute.valueSet.has(z.minute)) {
      cursorMs += 60_000;
      continue;
    }
    return cursorMs;
  }

  throw new CronParseError(
    `Cron expression "${parsed.source}" has no matching date within 4 years.`,
  );
};

export const computeNextCronRun = (
  expr: string,
  after: Date,
  opts?: ComputeNextCronRunOptions,
): Date => {
  const afterMs = after.getTime();
  if (!Number.isFinite(afterMs)) {
    throw new CronParseError("Reference date 'after' must be a valid Date.");
  }
  const parsed = parseCronExpression(expr);
  const startMs = Math.floor(afterMs / 60_000) * 60_000 + 60_000;
  const maxMs = afterMs + 4 * 366 * 86_400_000;
  const timezone = opts?.timezone?.trim() || "UTC";

  const matchMs =
    timezone === "UTC"
      ? computeNextUtc(parsed, startMs, maxMs)
      : computeNextZoned(parsed, startMs, maxMs, timezone);

  return new Date(matchMs + computeJitterMs(expr, opts));
};
