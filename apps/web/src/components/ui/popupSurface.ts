/** Grows out of its trigger, from whichever side Base UI placed it on. */
export const POPUP_MOTION_CLASS = [
  "origin-(--transform-origin) transition-[opacity,scale,translate] duration-180 ease-out-quint",
  "data-starting-style:scale-96 data-starting-style:opacity-0",
  "data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-100",
  "data-[side=bottom]:data-starting-style:-translate-y-1.5 data-[side=bottom]:data-ending-style:-translate-y-0.5",
  "data-[side=top]:data-starting-style:translate-y-1.5 data-[side=top]:data-ending-style:translate-y-0.5",
  "data-[side=right]:data-starting-style:-translate-x-1.5",
  "data-[side=left]:data-starting-style:translate-x-1.5",
].join(" ");

export const POPUP_SURFACE_CLASS = `${POPUP_MOTION_CLASS} rounded-card bg-menu shadow-menu outline-none`;
