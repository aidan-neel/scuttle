import { afterEach, describe, expect, test } from "bun:test";
import { formatCalendarDate } from "../../src/lib/calendarDate.ts";
import { dueDatePresets } from "../../src/lib/dueDatePresets.ts";

const originalZone = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalZone ?? "UTC";
});

const presets = (today: Date) => dueDatePresets(today).map(({ label, date }) => [label, date]);

describe("due date presets", () => {
  for (const zone of ["Pacific/Pago_Pago", "UTC", "Pacific/Kiritimati"]) {
    test(`offers the coming Sunday as the end of this week on a Monday in ${zone}`, () => {
      process.env.TZ = zone;
      expect(presets(new Date(2026, 10, 30, 23, 30))).toEqual([
        ["Today", "2026-11-30"],
        ["Tomorrow", "2026-12-01"],
        ["End of this week", "2026-12-06"],
        ["In one week", "2026-12-07"],
      ]);
    });
  }

  test("still offers the end of this week on a Friday, two days ahead", () => {
    expect(presets(new Date(2026, 11, 4))).toContainEqual(["End of this week", "2026-12-06"]);
  });

  test("hides the end of this week on a Saturday, when it is tomorrow", () => {
    expect(presets(new Date(2026, 11, 5))).toEqual([
      ["Today", "2026-12-05"],
      ["Tomorrow", "2026-12-06"],
      ["In one week", "2026-12-12"],
    ]);
  });

  test("hides the end of this week on a Sunday, when it is today", () => {
    expect(presets(new Date(2026, 11, 6))).toEqual([
      ["Today", "2026-12-06"],
      ["Tomorrow", "2026-12-07"],
      ["In one week", "2026-12-13"],
    ]);
  });

  test("keeps the weekday but not the year in a label across New Year", () => {
    const label = formatCalendarDate("2027-01-03", {
      weekday: true,
      year: "never",
      today: new Date(2026, 11, 28),
    });
    expect(label).toContain("Sun");
    expect(label).not.toContain("2027");
  });
});
