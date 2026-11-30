import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { toCalendarDate } from "../../../src/lib/calendarDate.ts";
import { Calendar } from "../../../src/components/ui/Calendar.tsx";

const originalZone = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalZone ?? "UTC";
});

const selectedDays = (value: string | null) =>
  [
    ...renderToStaticMarkup(<Calendar value={value} onSelect={() => {}} />).matchAll(
      /<td[^>]*aria-selected="true"[^>]*data-day="([^"]+)"/g,
    ),
  ].map((match) => match[1]);

describe("Calendar", () => {
  for (const zone of ["Pacific/Pago_Pago", "UTC", "Pacific/Kiritimati"]) {
    test(`selects the stored day in ${zone}`, () => {
      process.env.TZ = zone;
      expect(selectedDays("2026-11-29")).toEqual(["2026-11-29"]);
    });
  }

  test("selects nothing without a value or with an unreadable one", () => {
    expect(selectedDays(null)).toEqual([]);
    expect(selectedDays("next week")).toEqual([]);
  });

  test("shows the same number of weeks in every month so the popover keeps its size", () => {
    const weeks = (value: string) =>
      renderToStaticMarkup(<Calendar value={value} onSelect={() => {}} />).match(/<tr/g)?.length;
    expect(weeks("2026-02-10")).toBe(weeks("2026-08-10"));
  });

  test("starts the week on Monday", () => {
    const weekdays = [
      ...renderToStaticMarkup(<Calendar value={null} onSelect={() => {}} />).matchAll(
        /<th[^>]*aria-label="([^"]+)"/g,
      ),
    ].map((match) => match[1]);
    expect(weekdays[0]).toBe("Monday");
    expect(weekdays[6]).toBe("Sunday");
  });

  test("shows the chosen fill instead of the today fill when the chosen day is today", () => {
    const today = toCalendarDate(new Date());
    const todayButton = (value: string | null) =>
      new RegExp(`data-day="${today}"[^>]*>(<button[^>]*>)`).exec(
        renderToStaticMarkup(<Calendar value={value} onSelect={() => {}} />),
      )?.[1];
    expect(todayButton(null)).toContain("bg-fg/8");
    expect(todayButton(null)).not.toContain("bg-primary");
    expect(todayButton(today)).toContain("bg-primary");
    expect(todayButton(today)).not.toContain("bg-fg/8");
  });
});
