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
}

export interface ParsedCronExpression {
  readonly source: string;
  readonly expanded: string;
  readonly minute: CronField;
  readonly hour: CronField;
  readonly dayOfMonth: CronField;
  readonly month: CronField;
  readonly dayOfWeek: CronField;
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
  };
};

export const parseCronExpression = (expr: string): ParsedCronExpression => {
  const trimmed = expr.trim();
  if (trimmed.length === 0) {
    throw new CronParseError("Cron expression must be a non-empty string.");
  }

  let expanded = trimmed;
  if (trimmed.startsWith("@")) {
    const lower = trimmed.toLowerCase();
    const mapped = PRESETS[lower];
    if (!mapped) {
      throw new CronParseError(
        `Unknown cron preset "${trimmed}". Supported presets: @hourly, @daily, @weekly, @monthly.`,
      );
    }
    expanded = mapped;
  }

  const fields = expanded.split(/\s+/);
  if (fields.length !== 5) {
    throw new CronParseError(
      `Expected 5 cron fields (minute hour day-of-month month day-of-week), got ${fields.length}.`,
    );
  }

  return {
    source: trimmed,
    expanded: fields.join(" "),
    minute: parseField(fields[0]!, FIELD_SPECS[0]),
    hour: parseField(fields[1]!, FIELD_SPECS[1]),
    dayOfMonth: parseField(fields[2]!, FIELD_SPECS[2]),
    month: parseField(fields[3]!, FIELD_SPECS[3]),
    dayOfWeek: parseField(fields[4]!, FIELD_SPECS[4]),
  };
};

export type CronCheck =
  | { readonly ok: true; readonly cron: ParsedCronExpression }
  | { readonly ok: false; readonly message: string };

export const checkCronExpression = (expr: string): CronCheck => {
  try {
    return { ok: true, cron: parseCronExpression(expr) };
  } catch (cause) {
    if (cause instanceof CronParseError) return { ok: false, message: cause.message };
    throw cause;
  }
};
