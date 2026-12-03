const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseCalendarDate(value: string): Date | null {
  const match = CALENDAR_DATE.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return toCalendarDate(date) === value ? date : null;
}

export const toCalendarDate = (date: Date): string =>
  [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

export const calendarDateAfter = (days: number, today = new Date()): string =>
  toCalendarDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days));

export function formatCalendarDate(
  value: string,
  {
    weekday = false,
    year = "unless-current",
    today = new Date(),
  }: { weekday?: boolean; year?: "unless-current" | "never"; today?: Date } = {},
): string {
  const date = parseCalendarDate(value);
  if (date === null) return value;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(weekday ? { weekday: "short" } : {}),
    ...(year === "never" || date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
}
