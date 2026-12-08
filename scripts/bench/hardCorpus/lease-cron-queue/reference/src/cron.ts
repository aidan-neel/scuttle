export class CronError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CronError";
  }
}

export interface CronSchedule {
  readonly source: string;
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly days: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number>;
  readonly dayStar: boolean;
  readonly weekdayStar: boolean;
}

interface FieldSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
}

const FIELDS: ReadonlyArray<FieldSpec> = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
];

const INTEGER = /^\d+$/;

const number = (text: string, field: FieldSpec): number => {
  if (!INTEGER.test(text)) throw new CronError(`${field.name}: "${text}" is not a number`);
  const value = Number(text);
  if (value < field.min || value > field.max)
    throw new CronError(`${field.name}: ${value} is outside ${field.min}-${field.max}`);
  return value;
};

const parseField = (text: string, field: FieldSpec): Set<number> => {
  const values = new Set<number>();
  for (const item of text.split(",")) {
    if (item === "") throw new CronError(`${field.name}: empty list item`);
    const [range, stepText, extra] = item.split("/");
    if (extra !== undefined) throw new CronError(`${field.name}: "${item}" has two steps`);
    const step = stepText === undefined ? 1 : number(stepText, { ...field, min: 1, max: 1_000 });
    let low: number;
    let high: number;
    if (range === "*") {
      low = field.min;
      high = field.max;
    } else if (range!.includes("-")) {
      const [a, b, more] = range!.split("-");
      if (more !== undefined) throw new CronError(`${field.name}: "${range}" is not a range`);
      low = number(a!, field);
      high = number(b!, field);
      if (low > high) throw new CronError(`${field.name}: range ${low}-${high} is reversed`);
    } else {
      low = number(range!, field);
      high = stepText === undefined ? low : field.max;
    }
    for (let value = low; value <= high; value += step) values.add(value);
  }
  return values;
};

/** Parses a five-field cron expression: minute, hour, day of month, month, day of week. */
export const parseCron = (expression: string): CronSchedule => {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5)
    throw new CronError(`expected 5 fields, got ${parts.length} in "${expression}"`);
  const [minutes, hours, days, months, weekdays] = parts.map((part, i) =>
    parseField(part, FIELDS[i]!),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (weekdays.delete(7)) weekdays.add(0);
  return {
    source: expression,
    minutes,
    hours,
    days,
    months,
    weekdays,
    dayStar: parts[2]!.startsWith("*"),
    weekdayStar: parts[4]!.startsWith("*"),
  };
};

const dayMatches = (schedule: CronSchedule, date: Date): boolean => {
  const dom = schedule.days.has(date.getUTCDate());
  const dow = schedule.weekdays.has(date.getUTCDay());
  return schedule.dayStar || schedule.weekdayStar ? dom && dow : dom || dow;
};

export const matches = (schedule: CronSchedule | string, date: Date): boolean => {
  const s = typeof schedule === "string" ? parseCron(schedule) : schedule;
  return (
    s.months.has(date.getUTCMonth() + 1) &&
    dayMatches(s, date) &&
    s.hours.has(date.getUTCHours()) &&
    s.minutes.has(date.getUTCMinutes())
  );
};

const HORIZON_YEARS = 10;

/**
 * The first matching minute strictly after `after`, in UTC, or null if none falls within ten
 * years. Skips whole months, days and hours, so sparse schedules cost a few thousand steps at most.
 */
export const nextRun = (schedule: CronSchedule | string, after: Date): Date | null => {
  const s = typeof schedule === "string" ? parseCron(schedule) : schedule;
  const t = new Date(Math.floor(after.getTime() / 60_000) * 60_000 + 60_000);
  const limit = Date.UTC(after.getUTCFullYear() + HORIZON_YEARS, after.getUTCMonth(), 1);
  while (t.getTime() <= limit) {
    if (!s.months.has(t.getUTCMonth() + 1)) {
      t.setUTCMonth(t.getUTCMonth() + 1, 1);
      t.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!dayMatches(s, t)) {
      t.setUTCDate(t.getUTCDate() + 1);
      t.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!s.hours.has(t.getUTCHours())) {
      t.setUTCHours(t.getUTCHours() + 1, 0, 0, 0);
      continue;
    }
    if (!s.minutes.has(t.getUTCMinutes())) {
      t.setUTCMinutes(t.getUTCMinutes() + 1, 0, 0);
      continue;
    }
    return t;
  }
  return null;
};
