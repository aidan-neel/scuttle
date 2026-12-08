import { describe, expect, test } from "bun:test";
import { CronError, matches, nextRun, parseCron } from "../src/index.ts";

const at = (iso: string) => new Date(iso);
const next = (expr: string, after: string) => nextRun(expr, at(after))?.toISOString() ?? null;

const run = (expr: string, after: string, count: number) => {
  const out: string[] = [];
  let cursor: Date | null = at(after);
  for (let i = 0; i < count && cursor; i++) {
    cursor = nextRun(expr, cursor);
    if (cursor) out.push(cursor.toISOString().slice(0, 16));
  }
  return out;
};

describe("parsing", () => {
  test("rejects malformed expressions with CronError", () => {
    for (const bad of [
      "* * * *",
      "* * * * * *",
      "60 * * * *",
      "* 24 * * *",
      "* * 0 * *",
      "* * 32 * *",
      "* * * 13 *",
      "* * * * 8",
      "*/0 * * * *",
      "5-1 * * * *",
      "1,,2 * * * *",
      "a * * * *",
      "* * * JAN *",
      "1-2-3 * * * *",
      "-1 * * * *",
    ]) {
      expect(() => parseCron(bad)).toThrow(CronError);
    }
  });

  test("seven and zero both mean Sunday", () => {
    expect(parseCron("0 0 * * 7").weekdays.has(0)).toBe(true);
    expect(next("0 0 * * 7", "2026-12-07T00:00:00Z")).toBe("2026-12-13T00:00:00.000Z");
    expect(next("0 0 * * 5-7", "2026-12-12T12:00:00Z")).toBe("2026-12-13T00:00:00.000Z");
  });
});

describe("next run", () => {
  test("is strictly after the given time and truncates seconds", () => {
    expect(next("*/15 * * * *", "2026-05-01T10:07:00Z")).toBe("2026-05-01T10:15:00.000Z");
    expect(next("*/15 * * * *", "2026-05-01T10:15:00Z")).toBe("2026-05-01T10:30:00.000Z");
    expect(next("*/15 * * * *", "2026-05-01T10:14:59.999Z")).toBe("2026-05-01T10:15:00.000Z");
    expect(next("*/15 * * * *", "2026-05-01T10:15:30Z")).toBe("2026-05-01T10:30:00.000Z");
  });

  test("ranged steps start at the range start", () => {
    expect(run("10-30/7 * * * *", "2026-05-01T09:59:00Z", 4)).toEqual([
      "2026-05-01T10:10",
      "2026-05-01T10:17",
      "2026-05-01T10:24",
      "2026-05-01T11:10",
    ]);
    expect(run("5/20 3 * * *", "2026-05-01T00:00:00Z", 3)).toEqual([
      "2026-05-01T03:05",
      "2026-05-01T03:25",
      "2026-05-01T03:45",
    ]);
  });

  test("lists and weekday ranges", () => {
    expect(run("0 9,17 * * 1-5", "2026-12-11T12:00:00Z", 3)).toEqual([
      "2026-12-11T17:00",
      "2026-12-14T09:00",
      "2026-12-14T17:00",
    ]);
  });

  test("restricted day-of-month and day-of-week match as a union", () => {
    expect(run("0 0 13 * 5", "2026-01-01T00:00:00Z", 4)).toEqual([
      "2026-01-02T00:00",
      "2026-01-09T00:00",
      "2026-01-13T00:00",
      "2026-01-16T00:00",
    ]);
  });

  test("a day field that starts with * makes the two day fields an intersection", () => {
    expect(run("0 0 */2 * 1", "2026-06-01T00:00:00Z", 3)).toEqual([
      "2026-06-15T00:00",
      "2026-06-29T00:00",
      "2026-07-13T00:00",
    ]);
    expect(matches("0 0 * * 1", at("2026-06-08T00:00:00Z"))).toBe(true);
    expect(matches("0 0 * * 1", at("2026-06-09T00:00:00Z"))).toBe(false);
  });

  test("leap days, including the 2100 non-leap century", () => {
    expect(next("0 12 29 2 *", "2026-03-01T00:00:00Z")).toBe("2028-02-29T12:00:00.000Z");
    expect(next("0 12 29 2 *", "2096-03-01T00:00:00Z")).toBe("2104-02-29T12:00:00.000Z");
  });

  test("month-end schedules skip short months", () => {
    expect(run("30 6 31 * *", "2026-03-31T07:00:00Z", 3)).toEqual([
      "2026-05-31T06:30",
      "2026-07-31T06:30",
      "2026-08-31T06:30",
    ]);
  });

  test("rolls over the year boundary", () => {
    expect(next("59 23 31 12 *", "2026-12-31T23:59:00Z")).toBe("2027-12-31T23:59:00.000Z");
    expect(next("0 0 1 1 *", "2026-12-31T23:59:59Z")).toBe("2027-01-01T00:00:00.000Z");
  });

  test("an impossible date returns null quickly", () => {
    const started = performance.now();
    expect(nextRun("0 0 30 2 *", at("2026-01-01T00:00:00Z"))).toBeNull();
    expect(nextRun("0 0 31 4,6,9,11 *", at("2026-01-01T00:00:00Z"))).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });

  test("evaluates in UTC whatever the process time zone", () => {
    expect(next("0 0 * * *", "2026-03-08T07:30:00Z")).toBe("2026-03-09T00:00:00.000Z");
    expect(next("30 2 * * *", "2026-03-29T00:00:00Z")).toBe("2026-03-29T02:30:00.000Z");
    expect(matches("0 12 * * *", at("2026-07-01T12:00:00Z"))).toBe(true);
  });

  test("sparse schedules stay fast", () => {
    const started = performance.now();
    let cursor = at("2026-01-01T00:00:00Z");
    for (let i = 0; i < 300; i++) cursor = nextRun("0 4 29 2 1", cursor)!;
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(cursor.getUTCMonth()).toBe(1);
  });
});
