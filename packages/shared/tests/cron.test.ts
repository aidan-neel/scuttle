import { describe, expect, test } from "bun:test";
import { CronParseError, checkCronExpression, parseCronExpression } from "../src/cron.ts";

const rejects = (expression: string) => {
  const checked = checkCronExpression(expression);
  if (checked.ok) throw new Error(`Expected "${expression}" to be rejected.`);
  return checked.message;
};

describe("checkCronExpression", () => {
  test("rejects values outside each field's range with the allowed range in the message", () => {
    expect(rejects("61 * * * *")).toBe(
      'Invalid minute value "61": expected integer between 0 and 59.',
    );
    expect(rejects("0 25 * * *")).toBe(
      'Invalid hour value "25": expected integer between 0 and 23.',
    );
    expect(rejects("0 9 32 * *")).toBe(
      'Invalid day-of-month value "32": expected integer between 1 and 31.',
    );
    expect(rejects("0 9 * 13 *")).toBe(
      'Invalid month value "13": expected integer between 1 and 12.',
    );
    expect(rejects("0 9 * * 8")).toBe(
      'Invalid day-of-week value "8": expected integer between 0 and 7.',
    );
  });

  test("rejects a zero step, a bad field count, and names the server does not accept", () => {
    expect(rejects("*/0 * * * *")).toBe(
      'Invalid minute token "*/0": step must be a positive integer.',
    );
    expect(rejects("0 9 * *")).toBe(
      "Expected 5 cron fields (minute hour day-of-month month day-of-week), got 4.",
    );
    expect(rejects("0 9 * * MON")).toBe(
      'Invalid day-of-week value "MON": expected integer between 0 and 7.',
    );
    expect(rejects("   ")).toBe("Cron expression must be a non-empty string.");
  });

  test("accepts in-range expressions and treats day-of-week 7 as Sunday", () => {
    for (const expression of ["0 3 1 1 *", "*/15 * * * *", "0 9 * * 1-5", "0 9 * * 7"]) {
      expect(checkCronExpression(expression).ok).toBe(true);
    }
    expect(parseCronExpression("0 9 * * 7").dayOfWeek.values).toEqual([0]);
  });

  test("expands presets into the five fields they stand for", () => {
    expect(parseCronExpression("@weekly").expanded).toBe("0 0 * * 0");
    expect(parseCronExpression("  0  9 * * 1 ").expanded).toBe("0 9 * * 1");
  });
});

describe("parseCronExpression", () => {
  test("throws CronParseError for an out-of-range value", () => {
    expect(() => parseCronExpression("61 * * * *")).toThrow(CronParseError);
  });
});
