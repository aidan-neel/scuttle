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
  "grid h-7 w-full cursor-pointer place-items-center rounded-control text-meta tabular-nums outline-none transition-[background-color,color] duration-(--dur-hover) ease-hover focus-visible:shadow-focus";

const SELECTED_DAY_CLASS =
  "bg-primary font-bold text-on-primary hover:bg-(--fill-primary-hover-bottom) active:bg-(--fill-primary-press-bottom)";

const TODAY_CLASS = "bg-fg/8 hover:bg-fg/13 hover:text-fg active:bg-fg/17";

const PLAIN_DAY_CLASS = "hover:bg-(--wash) hover:text-fg active:bg-(--wash-strong)";

const dayClass = ({ selected, today, outside }: DayButtonProps["modifiers"]): string => {
  if (selected) return SELECTED_DAY_CLASS;
  const surface = today ? TODAY_CLASS : PLAIN_DAY_CLASS;
  if (!outside) return cn(surface, "font-bold text-fg");
  return cn(surface, today ? "text-fg-secondary" : "text-fg-muted");
};

function CalendarDay({ day: _day, modifiers, className: _class, ...props }: DayButtonProps) {
  const ref = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);

  return <button ref={ref} {...props} className={cn(DAY_CLASS, dayClass(modifiers))} />;
}

const navButton = (icon: typeof ChevronLeftIcon) =>
  function CalendarNavButton({ onClick, "aria-label": label }: ComponentProps<"button">) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        tooltip={false}
        className="text-fg-muted"
        aria-label={label}
        onClick={onClick}
      >
        <Icon icon={icon} className="size-2.5" />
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
      weekStartsOn={1}
      selected={selected}
      {...(selected ? { defaultMonth: selected } : {})}
      onSelect={(date) => onSelect(toCalendarDate(date))}
      components={COMPONENTS}
      classNames={{
        root: "relative",
        months: "",
        month: "",
        nav: "absolute top-0 right-0 flex gap-1.5",
        month_caption: "flex h-[1.375rem] items-center pl-1",
        caption_label: "text-meta font-bold text-fg",
        month_grid: "mt-1 w-full table-fixed border-collapse",
        weekday: "h-7 p-0 text-center text-meta font-normal text-fg-muted",
        day: "p-px",
      }}
    />
  );
}
