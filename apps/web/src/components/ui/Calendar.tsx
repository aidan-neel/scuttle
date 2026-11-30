import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
} from "@mynaui/icons-react";
import { type ComponentProps, useEffect, useRef } from "react";
import { type DayButtonProps, DayPicker } from "react-day-picker";
import { parseCalendarDate, toCalendarDate } from "@/lib/calendarDate.ts";
import { cn } from "@/lib/utils.ts";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

const DAY_CLASS =
  "relative grid h-8 w-full cursor-pointer place-items-center rounded-control text-label tabular-nums outline-none transition-[background-color,color] duration-(--dur-hover) ease-hover focus-visible:shadow-focus";

const TODAY_DOT_CLASS =
  "after:absolute after:bottom-[0.1875rem] after:size-[0.1875rem] after:rounded-full after:bg-current";

function CalendarDay({ day: _day, modifiers, className: _class, ...props }: DayButtonProps) {
  const ref = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);

  return (
    <button
      ref={ref}
      {...props}
      className={cn(
        DAY_CLASS,
        modifiers.selected
          ? "bg-primary font-medium text-on-primary"
          : "hover:bg-(--wash) hover:text-fg active:bg-(--wash-strong)",
        !modifiers.selected && (modifiers.outside ? "text-fg-muted" : "text-fg"),
        modifiers.today && cn("font-medium", TODAY_DOT_CLASS),
        modifiers.today && !modifiers.selected && "after:bg-primary",
      )}
    />
  );
}

const navButton = (icon: typeof ChevronLeftIcon) =>
  function CalendarNavButton({ onClick, "aria-label": label }: ComponentProps<"button">) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        tooltip={false}
        className="size-6"
        aria-label={label}
        onClick={onClick}
      >
        <Icon icon={icon} className="size-[0.9375rem]" />
      </Button>
    );
  };

const COMPONENTS = {
  DayButton: CalendarDay,
  PreviousMonthButton: navButton(ChevronLeftIcon),
  NextMonthButton: navButton(ChevronRightIcon),
};

export function Calendar({
  value,
  onSelect,
}: {
  readonly value: string | null;
  readonly onSelect: (value: string) => void;
}) {
  const selected = (value === null ? null : parseCalendarDate(value)) ?? undefined;
  return (
    <DayPicker
      mode="single"
      required
      showOutsideDays
      fixedWeeks
      selected={selected}
      {...(selected ? { defaultMonth: selected } : {})}
      onSelect={(date) => onSelect(toCalendarDate(date))}
      components={COMPONENTS}
      classNames={{
        root: "relative",
        months: "",
        month: "",
        nav: "absolute top-0 right-0 flex gap-0.5",
        month_caption: "flex h-6 items-center pl-1",
        caption_label: "text-label font-medium text-fg",
        month_grid: "mt-2 w-full table-fixed border-collapse",
        weekday: "h-6 p-0 text-center text-meta font-normal text-fg-muted",
        day: "p-0",
      }}
    />
  );
}
