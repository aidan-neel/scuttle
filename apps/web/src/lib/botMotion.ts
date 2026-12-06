import { type RefObject, useEffect } from "react";
import {
  createIdleBeatScheduler,
  type IdleBeatClock,
  type IdleBeatTarget,
} from "@/lib/botIdleBeats.ts";
import { BOT_IDLE_ROUTINES } from "@/lib/botMood.ts";
import { REDUCED_MOTION_QUERY } from "@/lib/motion.ts";

const HOVER_HOSTS = ':is(a, button, [role="button"], [role="radio"], [role="option"]):hover';
export const PAUSED_ATTRIBUTE = "data-bot-motion-paused";

export interface BotMotion {
  readonly add: (bot: HTMLElement) => void;
  readonly remove: (bot: HTMLElement) => void;
}

const inView = (bot: HTMLElement, win: Window) => {
  const rect = bot.getBoundingClientRect();

  return (
    rect.width > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < win.innerHeight &&
    rect.left < win.innerWidth
  );
};

const hovered = (bot: HTMLElement) => bot.matches(":hover") || bot.closest(HOVER_HOSTS) !== null;

const beatTarget = (bot: HTMLElement): IdleBeatTarget => ({
  routine: BOT_IDLE_ROUTINES.find((routine) => routine === bot.dataset.idle) ?? "look",
  play: (beat) => bot.setAttribute("data-beat", beat),
  stop: () => bot.removeAttribute("data-beat"),
});

export const createBotMotion = (win: Window, clock: IdleBeatClock): BotMotion => {
  const doc = win.document;
  const idle = new Set<HTMLElement>();
  const reducedMotion = win.matchMedia(REDUCED_MOTION_QUERY);
  const scheduler = createIdleBeatScheduler({
    clock,
    targets: () => [...idle].filter((bot) => !hovered(bot) && inView(bot, win)).map(beatTarget),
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
    add: (bot) => {
      idle.add(bot);
      sync();
    },
    remove: (bot) => {
      idle.delete(bot);
      bot.removeAttribute("data-beat");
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

export function useBotIdleBeats(ref: RefObject<HTMLElement | null>, idle: boolean) {
  useEffect(() => {
    const motion = sharedBotMotion();
    const bot = ref.current;
    if (!idle || bot === null) return;

    motion.add(bot);
    return () => motion.remove(bot);
  }, [ref, idle]);
}
