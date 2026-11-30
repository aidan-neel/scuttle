import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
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
});
