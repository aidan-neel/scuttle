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
      high = low;
    }
    for (let value = low; value <= high; value++) if (value % step === 0) values.add(value);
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

export const matches = (schedule: CronSchedule | string, date: Date): boolean => {
  const s = typeof schedule === "string" ? parseCron(schedule) : schedule;
  return (
    s.months.has(date.getMonth() + 1) &&
    s.days.has(date.getDate()) &&
    s.weekdays.has(date.getDay()) &&
    s.hours.has(date.getHours()) &&
    s.minutes.has(date.getMinutes())
  );
};

/** The first matching minute after `after`, or null if none falls within a year. */
export const nextRun = (schedule: CronSchedule | string, after: Date): Date | null => {
  const s = typeof schedule === "string" ? parseCron(schedule) : schedule;
  const t = new Date(after.getTime() + 60_000);
  t.setSeconds(0, 0);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (matches(s, t)) return t;
    t.setTime(t.getTime() + 60_000);
  }
  return null;
};
