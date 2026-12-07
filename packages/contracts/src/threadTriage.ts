import * as Schema from "effect/Schema";

export const IsoTimestamp = Schema.String.check(
  Schema.makeFilter(
    (value: string) =>
      (/^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))) ||
      "Use an ISO 8601 timestamp, such as 2026-12-08T09:00:00Z.",
  ),
);

export const ThreadOrganizeSimpleAction = Schema.Literals([
  "pin",
  "unpin",
  "unsnooze",
  "settle",
  "unsettle",
  "archive",
  "unarchive",
  "mark_unread",
  "mark_read",
]);
export type ThreadOrganizeSimpleAction = typeof ThreadOrganizeSimpleAction.Type;

export const OrganizeThreadInput = Schema.Union([
  Schema.Struct({ action: ThreadOrganizeSimpleAction }),
  Schema.Struct({
    action: Schema.Literal("snooze"),
    snoozedUntil: IsoTimestamp,
    wakeMessage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8_000))),
  }),
]);
export type OrganizeThreadInput = typeof OrganizeThreadInput.Type;
export type ThreadOrganizeAction = OrganizeThreadInput["action"];

export const SNOOZE_PRESETS = ["1h", "3h", "tomorrow", "next_week"] as const;
export type SnoozePreset = (typeof SNOOZE_PRESETS)[number];

const HOUR_MS = 60 * 60 * 1000;

/** `tomorrow` and `next_week` wake at 9am local time, the next day or the next Monday. */
export const resolveSnoozePreset = (preset: SnoozePreset, now: Date): Date => {
  if (preset === "1h") return new Date(now.getTime() + HOUR_MS);
  if (preset === "3h") return new Date(now.getTime() + 3 * HOUR_MS);

  const at = new Date(now);
  at.setHours(9, 0, 0, 0);
  const daysAhead = preset === "tomorrow" ? 1 : (8 - at.getDay()) % 7 || 7;
  at.setDate(at.getDate() + daysAhead);
  return at;
};
