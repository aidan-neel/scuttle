const SELECTED = "bg-fg/6";
const IDLE = "transition-colors duration-100 ease-out hover:bg-fg/4";

export const sidebarRowSurface = (selected: boolean) => (selected ? SELECTED : IDLE);

const THREAD_IDLE =
  "transition-colors duration-100 ease-out hover:bg-fg/4 has-[:focus-visible]:bg-fg/4 has-[[data-popup-open]]:bg-fg/4";

export const threadRowSurface = (selected: boolean) => (selected ? SELECTED : THREAD_IDLE);
