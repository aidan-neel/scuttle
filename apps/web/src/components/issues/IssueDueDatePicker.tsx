import { Popover } from "@base-ui/react/popover";
import { Calendar as CalendarIcon } from "@mynaui/icons-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Calendar } from "@/components/ui/Calendar.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { calendarDateAfter, formatCalendarDate } from "@/lib/calendarDate.ts";
import { cn } from "@/lib/utils.ts";
import { POPOVER_CLASS } from "./IssuePropertyPickers.tsx";

const PRESETS = [
  { label: "Today", days: 0 },
  { label: "Tomorrow", days: 1 },
  { label: "In 1 week", days: 7 },
] as const;

interface IssueDueDatePickerProps {
  readonly value: string | null;
  readonly onChange: (dueDate: string | null) => void;
  readonly className: string;
}

export function IssueDueDatePicker({ value, onChange, className }: IssueDueDatePickerProps) {
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const pick = (next: string | null) => {
    if (next !== value) onChange(next);
    setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={
          value === null ? "Due date" : `Due date, ${formatCalendarDate(value, { weekday: true })}`
        }
        className={cn(
          className,
          value === null ? "text-fg-muted" : "text-fg",
          "data-popup-open:border-edge-strong data-popup-open:bg-raised data-popup-open:text-fg",
        )}
      >
        <Icon icon={CalendarIcon} className="size-[0.9375rem] text-fg-muted" />
        <span>{value === null ? "Due date" : formatCalendarDate(value)}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-60 outline-none"
        >
          <Popover.Popup
            ref={popupRef}
            aria-label="Due date"
            initialFocus={() =>
              popupRef.current?.querySelector<HTMLElement>('[role="grid"] button[tabindex="0"]') ??
              true
            }
            className={cn(POPOVER_CLASS, "w-62 p-3")}
          >
            <Calendar value={value} onSelect={pick} />
            <div className="mt-2 flex gap-1">
              {PRESETS.map(({ label, days }) => {
                const date = calendarDateAfter(days);
                return (
                  <Button
                    key={label}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={date === value}
                    onClick={() => pick(date)}
                    className={cn("flex-1", date === value && "bg-selected text-fg")}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            <div className="mt-2 flex h-8 items-end justify-between gap-2 border-t border-edge pt-2">
              <span
                className={cn(
                  "self-center pl-1 text-label tabular-nums",
                  value === null ? "text-fg-muted" : "text-fg",
                )}
              >
                {value === null ? "No due date" : formatCalendarDate(value, { weekday: true })}
              </span>
              {value !== null && (
                <Button type="button" variant="ghost" size="sm" onClick={() => pick(null)}>
                  Clear
                </Button>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
