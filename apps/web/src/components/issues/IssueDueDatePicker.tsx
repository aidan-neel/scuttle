import { Popover } from "@base-ui/react/popover";
import {
  Calendar as CalendarIcon,
  CalendarX as CalendarXIcon,
  Check as CheckIcon,
} from "@mynaui/icons-react";
import { useRef, useState } from "react";
import { Calendar } from "@/components/ui/Calendar.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatCalendarDate } from "@/lib/calendarDate.ts";
import { dueDatePresets } from "@/lib/dueDatePresets.ts";
import { cn } from "@/lib/utils.ts";
import { POPOVER_CLASS } from "./IssuePropertyPickers.tsx";

const ROW_CLASS =
  "group flex h-7 w-full cursor-pointer items-center gap-2 rounded-chip px-2 text-label outline-none transition-[background-color] duration-(--dur-hover) ease-hover hover:bg-(--wash) active:bg-(--wash-strong) focus-visible:shadow-focus";

function PresetRow({
  label,
  date,
  icon,
  selected = false,
  onClick,
}: {
  readonly label: string;
  readonly date?: string;
  readonly icon: typeof CalendarIcon;
  readonly selected?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      aria-pressed={date === undefined ? undefined : selected}
      onClick={onClick}
      className={cn(ROW_CLASS, selected && "bg-selected")}
    >
      <Icon
        icon={selected ? CheckIcon : icon}
        className={cn("size-3.5 shrink-0", selected ? "text-fg" : "text-fg-faint")}
      />
      <span className="shrink-0 font-bold text-fg">{label}</span>
      {date !== undefined && (
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-right group-hover:text-fg-secondary",
            selected ? "text-fg-secondary" : "text-fg-muted",
          )}
        >
          {formatCalendarDate(date, { weekday: true, year: "never" })}
        </span>
      )}
    </button>
  );
}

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
          collisionAvoidance={{ side: "shift", align: "shift", fallbackAxisSide: "none" }}
          className="z-60 outline-none"
        >
          <Popover.Popup
            ref={popupRef}
            aria-label="Due date"
            initialFocus={() =>
              popupRef.current?.querySelector<HTMLElement>('[role="grid"] button[tabindex="0"]') ??
              true
            }
            className={cn(
              POPOVER_CLASS,
              "max-h-(--available-height) w-max overflow-y-auto overscroll-contain p-0",
            )}
          >
            <div className="p-1">
              {dueDatePresets().map(({ label, date }) => (
                <PresetRow
                  key={label}
                  label={label}
                  date={date}
                  icon={CalendarIcon}
                  selected={date === value}
                  onClick={() => pick(date)}
                />
              ))}
              {value !== null && (
                <PresetRow label="No due date" icon={CalendarXIcon} onClick={() => pick(null)} />
              )}
            </div>
            <div className="w-60 border-t border-line p-2">
              <Calendar value={value} onSelect={pick} />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
