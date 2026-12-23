import { easeOut, prefersSmooth } from "@/lib/motion.ts";
import { getRenderMode } from "@/lib/renderMode.ts";
import { surfaceAnchor, takeComposerHandoff } from "./composerHandoff.ts";

const GLIDE = { duration: 380, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };

const ENTRANCE: Keyframe[] = [
  { opacity: 0, transform: "translate3d(0, 10px, 0)" },
  { opacity: 1, transform: "none" },
];
const ENTRANCE_TIMING = { duration: 280, easing: `cubic-bezier(${easeOut.join(",")})` };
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
  const surface = column.querySelector(COMPOSER_SURFACE);
  if (surface === null) return;

  const landing = surfaceAnchor(surface.getBoundingClientRect());
  const x = handoff.centerX - landing.centerX;
  const y = handoff.top - landing.top;
  column.animate([{ transform: `translate3d(${x}px, ${y}px, 0)` }, { transform: "none" }], GLIDE);

  const page = column.closest("[data-workspace-canvas]");
  const riseIn = (selector: string, delay: number) =>
    page
      ?.querySelector(selector)
      ?.animate(ENTRANCE, { ...ENTRANCE_TIMING, delay, fill: "backwards" });
  riseIn("[data-thread-title]", TITLE_DELAY_MS);
  riseIn("[data-user-message]", MESSAGE_DELAY_MS);
}
