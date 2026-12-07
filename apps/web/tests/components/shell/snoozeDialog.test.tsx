import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  customSnoozeTime,
  formatSnoozeWake,
  SnoozeOptions,
} from "../../../src/components/shell/SnoozeDialog.tsx";

const NOW = new Date(2026, 11, 9, 15, 30);

describe("SnoozeDialog", () => {
  test("offers 1 hour, tomorrow and next week with each wake time", () => {
    const markup = renderToStaticMarkup(
      <SnoozeOptions now={NOW} pending={false} onPick={() => undefined} />,
    );

    expect(markup).toContain("In 1 hour");
    expect(markup).toContain("Tomorrow");
    expect(markup).toContain("Next week");
    expect(markup).toContain(formatSnoozeWake(new Date(2026, 11, 9, 16, 30), NOW));
    expect(markup).toContain(formatSnoozeWake(new Date(2026, 11, 14, 9, 0), NOW));
  });

  test("reads a custom date and time as a local moment", () => {
    expect(customSnoozeTime("2026-12-24", "18:45")).toEqual(new Date(2026, 11, 24, 18, 45));
    expect(customSnoozeTime("2026-12-24", "25:00")).toBeNull();
    expect(customSnoozeTime("2026-02-30", "09:00")).toBeNull();
  });

  test("shows only the time for a wake later today and the day for later dates", () => {
    const today = formatSnoozeWake(new Date(2026, 11, 9, 18, 0), NOW);
    const later = formatSnoozeWake(new Date(2026, 11, 14, 9, 0), NOW);

    expect(today).not.toContain(",");
    expect(later).toContain(",");
  });
});
