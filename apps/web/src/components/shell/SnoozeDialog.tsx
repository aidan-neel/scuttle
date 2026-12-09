import { resolveSnoozePreset, type SnoozePreset, type Thread } from "@scuttle/contracts";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Calendar } from "@/components/ui/Calendar.tsx";
import { DialogAlert, DialogShell, DialogTitle } from "@/components/ui/DialogShell.tsx";
import { calendarDateAfter, parseCalendarDate } from "@/lib/calendarDate.ts";

export interface SnoozeTarget {
  readonly id: Thread["id"];
  readonly title: string;
}

const PRESETS = [
  { preset: "1h", label: "In 1 hour" },
  { preset: "tomorrow", label: "Tomorrow" },
  { preset: "next_week", label: "Next week" },
] as const satisfies ReadonlyArray<{ preset: SnoozePreset; label: string }>;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The local moment a calendar date and `HH:MM` time name, or null when either is malformed. */
export const customSnoozeTime = (calendarDate: string, time: string): Date | null => {
  const day = parseCalendarDate(calendarDate);
  const match = TIME.exec(time);
  if (day === null || match === null) return null;
  day.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return day;
};

export const formatSnoozeWake = (wake: Date, now: Date): string => {
  const time = wake.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameDay = wake.toDateString() === now.toDateString();
  if (sameDay) return time;
  const day = wake.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return `${day}, ${time}`;
};

const OPTION_CLASS =
  "flex h-9 w-full cursor-pointer items-center gap-3 rounded-control px-3 text-label text-fg-secondary outline-none transition-[background-color,color] duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus active:bg-(--wash-strong) disabled:pointer-events-none disabled:opacity-50";

export function SnoozeOptions({
  now,
  pending,
  onPick,
}: {
  readonly now: Date;
  readonly pending: boolean;
  readonly onPick: (wake: Date) => void;
}) {
  return (
    <ul className="flex flex-col gap-px" aria-label="Snooze until">
      {PRESETS.map(({ preset, label }) => {
        const wake = resolveSnoozePreset(preset, now);
        return (
          <li key={preset}>
            <button
              type="button"
              tabIndex={0}
              disabled={pending}
              className={OPTION_CLASS}
              onClick={() => onPick(wake)}
            >
              <span className="flex-1 text-left">{label}</span>
              <span className="text-meta text-fg-muted tabular-nums">
                {formatSnoozeWake(wake, now)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SnoozeForm({
  failed,
  onClose,
  onSnooze,
}: {
  readonly failed: boolean;
  readonly onClose: () => void;
  readonly onSnooze: (wake: Date) => void;
}) {
  const [now] = useState(() => new Date());
  const [custom, setCustom] = useState(false);
  const [date, setDate] = useState(() => calendarDateAfter(1, now));
  const [time, setTime] = useState("09:00");

  const customWake = customSnoozeTime(date, time);
  const customInFuture = customWake !== null && customWake.getTime() > Date.now();

  const submitCustom = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (customWake !== null && customInFuture) onSnooze(customWake);
  };

  return (
    <form onSubmit={submitCustom}>
      <div className="flex flex-col gap-1 px-5 pt-5">
        <DialogTitle>Snooze thread</DialogTitle>
        <p className="text-label text-fg-muted">
          It leaves your thread list and comes back marked unread.
        </p>
      </div>
      <div className="px-3 pt-3">
        <SnoozeOptions now={now} pending={false} onPick={onSnooze} />
        <button
          type="button"
          tabIndex={0}
          aria-expanded={custom}
          className={OPTION_CLASS}
          onClick={() => setCustom((open) => !open)}
        >
          <span className="flex-1 text-left">Pick a date and time…</span>
        </button>
      </div>
      {custom && (
        <div className="flex flex-col gap-3 px-5 pt-2">
          <Calendar value={date} onSelect={setDate} />
          <label className="flex items-center gap-3 text-label text-fg-secondary">
            Time
            <input
              type="time"
              aria-label="Wake time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className="h-8 flex-1 rounded-control bg-chrome px-3 text-label text-fg tabular-nums shadow-raised outline-none focus:shadow-focus disabled:opacity-50"
            />
          </label>
        </div>
      )}
      <div className="flex items-center gap-2 py-4 pr-4 pl-5">
        <div className="min-w-0 flex-1">
          {failed && <DialogAlert message="Could not snooze thread." />}
          {!failed && custom && customWake !== null && !customInFuture && (
            <DialogAlert message="Pick a time in the future." />
          )}
        </div>
        <Button type="button" variant="ghost" size="dialog" onClick={onClose}>
          Cancel
        </Button>
        {custom && (
          <Button type="submit" variant="primary" size="dialog" disabled={!customInFuture}>
            Snooze
          </Button>
        )}
      </div>
    </form>
  );
}

/**
 * Picking a wake time closes the dialog at once and the thread leaves the list optimistically. If
 * the snooze fails, the thread comes back and the dialog reopens with the error.
 */
export function SnoozeDialog({
  thread,
  onOpenChange,
  onSnooze,
}: {
  readonly thread: SnoozeTarget | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSnooze: (threadId: Thread["id"], until: string) => Promise<unknown>;
}) {
  const [failure, setFailure] = useState<SnoozeTarget | null>(null);
  const target = thread ?? failure;
  const retrying = failure !== null && failure.id === target?.id;

  const close = () => {
    setFailure(null);
    onOpenChange(false);
  };

  const snooze = (snoozed: SnoozeTarget, wake: Date) => {
    close();
    void onSnooze(snoozed.id, wake.toISOString()).catch(() => setFailure(snoozed));
  };

  return (
    <DialogShell
      open={target !== null}
      onOpenChange={(open) => (open ? onOpenChange(true) : close())}
      className="top-[18vh] w-[min(22.5rem,calc(100vw-2rem))]"
    >
      {target !== null && (
        <SnoozeForm
          key={`${target.id}:${retrying}`}
          failed={retrying}
          onClose={close}
          onSnooze={(wake) => snooze(target, wake)}
        />
      )}
    </DialogShell>
  );
}
