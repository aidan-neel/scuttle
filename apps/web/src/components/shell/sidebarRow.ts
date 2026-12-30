import { cn } from "@/lib/utils.ts";

const SELECTED = "bg-fg/9";
const IDLE = "transition-colors duration-100 ease-out hover:bg-fg/4";

export const sidebarRowSurface = (selected: boolean) => (selected ? SELECTED : IDLE);

const THREAD_IDLE =
  "transition-colors duration-100 ease-out hover:bg-fg/4 has-[:focus-visible]:bg-fg/4 has-[[data-popup-open]]:bg-fg/4";

export const threadRowSurface = (selected: boolean) => (selected ? SELECTED : THREAD_IDLE);

/** One 30px line: a 20px icon column, a label, and whatever trails it. */
export const navRowClass = (active: boolean) =>
  cn(
    "flex h-[1.875rem] w-full cursor-pointer items-center gap-2 rounded-row pr-2.5 pl-2 text-left text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
    active ? `${SELECTED} text-fg` : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
  );
