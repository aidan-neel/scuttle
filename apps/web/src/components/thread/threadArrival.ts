import { easeOut, prefersSmooth } from "@/lib/motion.ts";
import { getRenderMode } from "@/lib/renderMode.ts";
import { type SurfaceBox, takeComposerHandoff } from "./composerHandoff.ts";

const GLIDE = { duration: 380, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };

const ENTRANCE: Keyframe[] = [
  { opacity: 0, transform: "translate3d(0, 10px, 0)" },
  { opacity: 1, transform: "none" },
];
const ENTRANCE_TIMING = { duration: 280, easing: `cubic-bezier(${easeOut.join(",")})` };
const FADE_IN: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
const FADE_TIMING = { duration: 240, easing: "ease-out", delay: 90, fill: "backwards" } as const;
const TITLE_DELAY_MS = 60;
const MESSAGE_DELAY_MS = 100;

export const COMPOSER_SURFACE = "[data-composer] form";

/**
 * Glides a new thread's composer down from where Home had it, while the title and first message
 * rise in behind it. It moves `column`, inside the dock, because the dock itself is measured for
 * the crew rail's clearance. Nothing fills forwards: a transform left behind would trap the
 * popovers and fixed layers inside the column.
 */
export function playThreadArrival(threadId: string, column: HTMLElement): void {
  const handoff = takeComposerHandoff(threadId);
  if (handoff === null || !prefersSmooth() || getRenderMode() === "software") return;
  const surface = column.querySelector<HTMLElement>(COMPOSER_SURFACE);
  if (surface === null) return;

  const landing = surface.getBoundingClientRect();
  const x = centerX(handoff.surface) - centerX(landing);
  const y = bottom(handoff.surface) - bottom(landing);
  column.animate([{ transform: `translate3d(${x}px, ${y}px, 0)` }, { transform: "none" }], GLIDE);
  settleSurface(surface, handoff.surface, landing);
  column.querySelector("[data-composer-tray]")?.animate(FADE_IN, FADE_TIMING);

  const page = column.closest("[data-workspace-canvas]");
  const riseIn = (selector: string, delay: number) =>
    page
      ?.querySelector(selector)
      ?.animate(ENTRANCE, { ...ENTRANCE_TIMING, delay, fill: "backwards" });
  riseIn("[data-thread-title]", TITLE_DELAY_MS);
  riseIn("[data-user-message]", MESSAGE_DELAY_MS);
}

const centerX = ({ left, width }: SurfaceBox) => left + width / 2;
const bottom = ({ top, height }: SurfaceBox) => top + height;

/**
 * Home's composer is taller and narrower than a thread's. A stand-in fill takes Home's shape and
 * settles into the thread's, while the add and send buttons slide out from where Home had them, so
 * neither the surface nor its controls jump. The real surface never changes size, so nothing
 * around it reflows.
 */
function settleSurface(surface: HTMLElement, home: SurfaceBox, landing: SurfaceBox): void {
  const rise = home.height - landing.height;
  const inset = (landing.width - home.width) / 2;
  if (rise === 0 && inset === 0) return;

  const fill = document.createElement("span");
  fill.setAttribute("aria-hidden", "true");
  fill.className = "pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-composer";
  surface.classList.add("isolate", "bg-transparent!");
  surface.prepend(fill);

  const settling = fill.animate(
    [{ inset: `${-rise}px ${inset}px 0 ${inset}px` }, { inset: "0px" }],
    GLIDE,
  );
  const dropFill = () => {
    fill.remove();
    surface.classList.remove("isolate", "bg-transparent!");
  };
  settling.onfinish = dropFill;
  settling.oncancel = dropFill;

  const slideFrom = (selector: string, offset: number) =>
    surface
      .querySelector(selector)
      ?.animate([{ transform: `translate3d(${offset}px, 0, 0)` }, { transform: "none" }], GLIDE);
  slideFrom("[data-composer-add]", inset);
  slideFrom("[data-composer-actions]", -inset);
}
