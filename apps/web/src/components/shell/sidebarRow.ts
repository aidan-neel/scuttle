const SELECTED =
  "[background:linear-gradient(180deg,var(--fill-raised-top),var(--fill-raised-bottom))] shadow-(--shadow-raised)";
const IDLE = "transition-colors duration-100 ease-out hover:bg-fg/4";

export const sidebarRowSurface = (selected: boolean) => (selected ? SELECTED : IDLE);
