const SELECTED =
  "[background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))] shadow-(--shadow-raised)";
const IDLE = "transition-colors duration-100 ease-out hover:bg-fg/4";

export const sidebarRowSurface = (selected: boolean) => (selected ? SELECTED : IDLE);

const THREAD_SELECTED = "bg-fg/8";
const THREAD_IDLE =
  "transition-[background-color,box-shadow] duration-100 ease-out hover:bg-fg/4 hover:inset-ring hover:inset-ring-fg/6 has-[:focus-visible]:bg-fg/4 has-[:focus-visible]:inset-ring has-[:focus-visible]:inset-ring-fg/6 has-[[data-popup-open]]:bg-fg/4 has-[[data-popup-open]]:inset-ring has-[[data-popup-open]]:inset-ring-fg/6";

export const threadRowSurface = (selected: boolean) => (selected ? THREAD_SELECTED : THREAD_IDLE);
