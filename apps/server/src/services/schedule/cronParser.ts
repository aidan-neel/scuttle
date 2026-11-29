export class CronParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CronParseError";
  }
}

export interface CronField {
  readonly values: ReadonlyArray<number>;
  readonly valueSet: ReadonlySet<number>;
  readonly isWildcard: boolean;
  readonly raw: string;
}

export interface ParsedCronExpression {
  readonly source: string;
  readonly preset?: string;
  readonly minute: CronField;
  readonly hour: CronField;
  readonly dayOfMonth: CronField;
  readonly month: CronField;
  readonly dayOfWeek: CronField;
}

export interface ComputeNextCronRunOptions {
  readonly exactTiming?: boolean;
  readonly seedKey?: string;
  readonly timezone?: string;
}

interface FieldSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly normalize?: (value: number) => number;
}

const PRESETS: Readonly<Record<string, string>> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
};

const FIELD_SPECS: readonly [FieldSpec, FieldSpec, FieldSpec, FieldSpec, FieldSpec] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day-of-month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day-of-week", min: 0, max: 7, normalize: (v) => (v === 7 ? 0 : v) },
];

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const parseStrictInt = (raw: string): number | null => {
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

const parseFieldPart = (part: string, spec: FieldSpec): ReadonlyArray<number> => {
  const slashParts = part.split("/");
  if (slashParts.length > 2) {
    throw new CronParseError(`Invalid ${spec.name} token "${part}": multiple '/' separators.`);
  }
  const rangePart = slashParts[0]!;
  const stepRaw = slashParts[1];
  let step = 1;
  if (stepRaw !== undefined) {
    const parsedStep = parseStrictInt(stepRaw);
    if (parsedStep === null || parsedStep < 1) {
      throw new CronParseError(
        `Invalid ${spec.name} token "${part}": step must be a positive integer.`,
      );
    }
    step = parsedStep;
  }

  let start: number;
  let end: number;

  if (rangePart === "*") {
    start = spec.min;
    end = spec.max;
  } else if (rangePart.includes("-")) {
    const bounds = rangePart.split("-");
    if (bounds.length !== 2) {
      throw new CronParseError(`Invalid ${spec.name} range "${part}".`);
    }
    const rawStart = parseStrictInt(bounds[0]!);
    const rawEnd = parseStrictInt(bounds[1]!);
    if (
      rawStart === null ||
      rawEnd === null ||
      rawStart < spec.min ||
      rawStart > spec.max ||
      rawEnd < spec.min ||
      rawEnd > spec.max
    ) {
      throw new CronParseError(
        `Invalid ${spec.name} range "${part}": values must be integers between ${spec.min} and ${spec.max}.`,
      );
    }
    if (rawStart > rawEnd) {
      throw new CronParseError(
        `Invalid ${spec.name} range "${part}": start (${rawStart}) cannot exceed end (${rawEnd}).`,
      );
    }
    start = rawStart;
    end = rawEnd;
  } else {
    const single = parseStrictInt(rangePart);
    if (single === null || single < spec.min || single > spec.max) {
      throw new CronParseError(
        `Invalid ${spec.name} value "${part}": expected integer between ${spec.min} and ${spec.max}.`,
      );
    }
    start = single;
    end = stepRaw !== undefined ? spec.max : single;
  }

  const normalize = spec.normalize ?? ((v: number) => v);
  const out: number[] = [];
  for (let v = start; v <= end; v += step) {
    out.push(normalize(v));
  }
  return out;
};

const parseField = (raw: string, spec: FieldSpec): CronField => {
  const parts = raw.split(",");
  const values = new Set<number>();
  for (const part of parts) {
    if (part.length === 0) {
      throw new CronParseError(`Invalid ${spec.name} field "${raw}": empty list item.`);
    }
    for (const v of parseFieldPart(part, spec)) {
      values.add(v);
    }
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    values: sorted,
    valueSet: new Set(sorted),
    isWildcard: raw === "*",
    raw,
  };
};

export const parseCronExpression = (expr: string): ParsedCronExpression => {
  const trimmed = expr.trim();
  if (trimmed.length === 0) {
    throw new CronParseError("Cron expression must be a non-empty string.");
  }

  let expanded = trimmed;
  let preset: string | undefined;
  if (trimmed.startsWith("@")) {
    const lower = trimmed.toLowerCase();
    const mapped = PRESETS[lower];
    if (!mapped) {
      throw new CronParseError(
        `Unknown cron preset "${trimmed}". Supported presets: @hourly, @daily, @weekly, @monthly.`,
      );
    }
    expanded = mapped;
    preset = lower;
  }

  const fields = expanded.split(/\s+/);
  if (fields.length !== 5) {
    throw new CronParseError(
      `Expected 5 cron fields (minute hour day-of-month month day-of-week), got ${fields.length}.`,
    );
  }

  return {
    source: trimmed,
    ...(preset ? { preset } : {}),
    minute: parseField(fields[0]!, FIELD_SPECS[0]),
    hour: parseField(fields[1]!, FIELD_SPECS[1]),
    dayOfMonth: parseField(fields[2]!, FIELD_SPECS[2]),
    month: parseField(fields[3]!, FIELD_SPECS[3]),
    dayOfWeek: parseField(fields[4]!, FIELD_SPECS[4]),
  };
};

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

const pad2 = (n: number): string => String(n).padStart(2, "0");

const formatWeekdays = (values: ReadonlyArray<number>): string =>
  values.map((d) => WEEKDAY_NAMES[d] ?? String(d)).join(", ");

export const describeCronExpression = (expr: string): string => {
  const parsed = parseCronExpression(expr);
  const minRaw = parsed.minute.raw;
  const hourRaw = parsed.hour.raw;
  const domRaw = parsed.dayOfMonth.raw;
  const monRaw = parsed.month.raw;
  const dowRaw = parsed.dayOfWeek.raw;

  if (minRaw === "*" && hourRaw === "*" && domRaw === "*" && monRaw === "*" && dowRaw === "*") {
    return "Every minute";
  }
  if (
    /^\*\/\d+$/.test(minRaw) &&
    hourRaw === "*" &&
    domRaw === "*" &&
    monRaw === "*" &&
    dowRaw === "*"
  ) {
    const step = minRaw.slice(2);
    return step === "1" ? "Every minute" : `Every ${step} minutes`;
  }
  if (
    minRaw === "0" &&
    /^\*\/\d+$/.test(hourRaw) &&
    domRaw === "*" &&
    monRaw === "*" &&
    dowRaw === "*"
  ) {
    const step = hourRaw.slice(2);
    return step === "1" ? "Every hour" : `Every ${step} hours`;
  }
  if (minRaw === "0" && hourRaw === "*" && domRaw === "*" && monRaw === "*" && dowRaw === "*") {
    return "Every hour";
  }

  if (parsed.minute.values.length === 1 && parsed.hour.values.length === 1) {
    const time = `${pad2(parsed.hour.values[0]!)}:${pad2(parsed.minute.values[0]!)}`;
    if (domRaw === "*" && monRaw === "*" && dowRaw === "*") {
      return `Every day at ${time}`;
    }
    if (domRaw === "*" && monRaw === "*" && !parsed.dayOfWeek.isWildcard) {
      return `Every ${formatWeekdays(parsed.dayOfWeek.values)} at ${time}`;
    }
    if (!parsed.dayOfMonth.isWildcard && monRaw === "*" && dowRaw === "*") {
      return `Monthly on day ${parsed.dayOfMonth.values.join(", ")} at ${time}`;
    }
  }

  const parts = [
    `minute ${minRaw}`,
    `hour ${hourRaw}`,
    domRaw === "*" ? null : `day ${domRaw}`,
    monRaw === "*" ? null : `month ${monRaw}`,
    dowRaw === "*" ? null : `weekday ${formatWeekdays(parsed.dayOfWeek.values)}`,
  ].filter((part): part is string => part !== null);

  return `Cron (${parts.join(", ")})`;
};
