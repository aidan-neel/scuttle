import { afterEach, describe, expect, test } from "bun:test";
import {
  calendarDateAfter,
  formatCalendarDate,
  parseCalendarDate,
  toCalendarDate,
} from "../../src/lib/calendarDate.ts";

const ZONES = [
  "Pacific/Pago_Pago",
  "America/Los_Angeles",
  "UTC",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
];
const originalZone = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalZone ?? "UTC";
});

describe("calendar dates", () => {
  for (const zone of ZONES) {
    test(`keeps the same day through parse and store in ${zone}`, () => {
      process.env.TZ = zone;
      for (const value of ["2026-11-29", "2026-01-01", "2026-12-31", "2028-02-29"]) {
        const date = parseCalendarDate(value);
        expect(date?.getDate()).toBe(Number(value.slice(8)));
        expect(date && toCalendarDate(date)).toBe(value);
      }
    });
  }

  test("uses the local day, not the UTC day, when the two differ", () => {
    process.env.TZ = "America/Los_Angeles";
    const evening = new Date("2026-11-30T03:11:00Z");
    expect(calendarDateAfter(0, evening)).toBe("2026-11-29");
    expect(calendarDateAfter(1, evening)).toBe("2026-11-30");
  });

  test("counts days across a daylight saving change", () => {
    process.env.TZ = "America/Los_Angeles";
    expect(calendarDateAfter(1, new Date(2026, 9, 31, 23, 30))).toBe("2026-11-01");
    expect(calendarDateAfter(7, new Date(2026, 9, 31, 23, 30))).toBe("2026-11-07");
  });

  test("rejects text that is not a real date", () => {
    for (const value of ["", "soon", "2026-02-30", "2026-13-01", "2026-11-29T00:00:00Z"]) {
      expect(parseCalendarDate(value)).toBeNull();
    }
  });
});

describe("formatCalendarDate", () => {
  const today = new Date(2026, 10, 29);

  test("leaves the year out only for the current year", () => {
    expect(formatCalendarDate("2026-11-29", { today })).not.toContain("2026");
    expect(formatCalendarDate("2027-01-02", { today })).toContain("2027");
  });

  test("shows a stored value it cannot parse unchanged", () => {
    expect(formatCalendarDate("next week", { today })).toBe("next week");
  });
});
