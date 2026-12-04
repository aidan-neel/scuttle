import { type RefObject, useEffect } from "react";
import {
  createIdleBeatScheduler,
  type IdleBeatClock,
  type IdleBeatTarget,
} from "@/lib/botIdleBeats.ts";
import { BOT_IDLE_ROUTINES } from "@/lib/botMood.ts";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const HOVER_HOSTS = ':is(a, button, [role="button"], [role="radio"], [role="option"]):hover';
export const PAUSED_ATTRIBUTE = "data-bot-motion-paused";

export interface BotMotion {
  readonly add: (svg: SVGSVGElement) => void;
  readonly remove: (svg: SVGSVGElement) => void;
}

const inView = (svg: SVGSVGElement, win: Window) => {
  const rect = svg.getBoundingClientRect();

  return (
    rect.width > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < win.innerHeight &&
    rect.left < win.innerWidth
  );
};

const hovered = (svg: SVGSVGElement) => svg.matches(":hover") || svg.closest(HOVER_HOSTS) !== null;

const beatTarget = (svg: SVGSVGElement): IdleBeatTarget => ({
  routine: BOT_IDLE_ROUTINES.find((routine) => routine === svg.dataset.idle) ?? "look",
  play: (beat) => svg.setAttribute("data-beat", beat),
  stop: () => svg.removeAttribute("data-beat"),
});

export const createBotMotion = (win: Window, clock: IdleBeatClock): BotMotion => {
  const doc = win.document;
  const idle = new Set<SVGSVGElement>();
  const reducedMotion = win.matchMedia(REDUCED_MOTION);
  const scheduler = createIdleBeatScheduler({
    clock,
    targets: () => [...idle].filter((svg) => !hovered(svg) && inView(svg, win)).map(beatTarget),
  });

  const sync = () => {
    const hidden = doc.visibilityState === "hidden";
    doc.documentElement.toggleAttribute(PAUSED_ATTRIBUTE, hidden);
    if (idle.size > 0 && !hidden && doc.hasFocus() && !reducedMotion.matches) {
      scheduler.resume();
    } else {
      scheduler.pause();
    }
  };

  doc.addEventListener("visibilitychange", sync);
  win.addEventListener("focus", sync);
  win.addEventListener("blur", sync);
  reducedMotion.addEventListener("change", sync);
  sync();

  return {
    add: (svg) => {
      idle.add(svg);
      sync();
    },
    remove: (svg) => {
      idle.delete(svg);
      svg.removeAttribute("data-beat");
      sync();
    },
  };
};

let shared: BotMotion | null = null;

const sharedBotMotion = () => {
  shared ??= createBotMotion(window, {
    setTimer: (run, ms) => {
      const timer = window.setTimeout(run, ms);
      return () => window.clearTimeout(timer);
    },
    random: Math.random,
  });

  return shared;
};

export function useBotIdleBeats(ref: RefObject<SVGSVGElement | null>, idle: boolean) {
  useEffect(() => {
    const motion = sharedBotMotion();
    const svg = ref.current;
    if (!idle || svg === null) return;

    motion.add(svg);
    return () => motion.remove(svg);
  }, [ref, idle]);
}
