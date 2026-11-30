import { calendarDateAfter } from "./calendarDate.ts";

export interface DueDatePreset {
  readonly label: string;
  readonly date: string;
}

export function dueDatePresets(today = new Date()): ReadonlyArray<DueDatePreset> {
  const daysUntilSunday = (7 - today.getDay()) % 7;
  const preset = (label: string, days: number): DueDatePreset => ({
    label,
    date: calendarDateAfter(days, today),
  });
  return [
    preset("Today", 0),
    preset("Tomorrow", 1),
    ...(daysUntilSunday > 1 ? [preset("End of this week", daysUntilSunday)] : []),
    preset("In one week", 7),
  ];
}
