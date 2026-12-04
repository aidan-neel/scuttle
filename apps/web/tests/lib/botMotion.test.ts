import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { IDLE_BEAT_MIN_GAP_MS } from "@/lib/botIdleBeats.ts";
import { createBotMotion, PAUSED_ATTRIBUTE } from "@/lib/botMotion.ts";
import { fakeClock } from "../support/fakeClock.ts";

const BEAT_ROLLS = [0, 0, 0.9];

beforeAll(() => {
  GlobalRegistrator.register();
});

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute(PAUSED_ATTRIBUTE);
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const environment = () => {
  const state = { focused: true, visibility: "visible", reducedMotion: false };
  spyOn(document, "hasFocus").mockImplementation(() => state.focused);
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state.visibility,
  });
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  Object.defineProperty(query, "matches", {
    configurable: true,
    get: () => state.reducedMotion,
  });
  spyOn(window, "matchMedia").mockImplementation(() => query);

  return {
    state,
    changeMotion: () => query.dispatchEvent(new Event("change")),
    changeVisibility: () => document.dispatchEvent(new Event("visibilitychange")),
  };
};

const idleBot = (routine: string, rect = { top: 10, left: 10, width: 24, height: 24 }) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("data-idle", routine);
  document.body.append(svg);
  spyOn(svg, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height }),
  );

  return svg;
};

describe("createBotMotion", () => {
  test("gives one visible idle bot a one-shot beat and then lets it rest", () => {
    environment();
    const fake = fakeClock(BEAT_ROLLS);
    const motion = createBotMotion(window, fake.clock);
    const bot = idleBot("peek");

    motion.add(bot);
    fake.advance(IDLE_BEAT_MIN_GAP_MS);
    expect(bot.getAttribute("data-beat")).toBe("peek");

    fake.advance(2_000);
    expect(bot.hasAttribute("data-beat")).toBe(false);
  });

  test("never beats a bot that is scrolled out of view or hidden", () => {
    environment();
    const fake = fakeClock(BEAT_ROLLS);
    const motion = createBotMotion(window, fake.clock);
    const below = idleBot("look", { top: 5_000, left: 10, width: 24, height: 24 });
    const collapsed = idleBot("look", { top: 10, left: 10, width: 0, height: 0 });

    motion.add(below);
    motion.add(collapsed);
    fake.advance(60_000);

    expect(below.hasAttribute("data-beat")).toBe(false);
    expect(collapsed.hasAttribute("data-beat")).toBe(false);
    expect(fake.pending()).toBe(1);
  });

  test("stops beating and pauses every bot while the page is hidden", () => {
    const env = environment();
    const fake = fakeClock(BEAT_ROLLS);
    const motion = createBotMotion(window, fake.clock);
    const bot = idleBot("look");

    motion.add(bot);
    fake.advance(IDLE_BEAT_MIN_GAP_MS);
    expect(bot.getAttribute("data-beat")).toBe("look");
    env.state.visibility = "hidden";
    env.changeVisibility();

    expect(bot.hasAttribute("data-beat")).toBe(false);
    expect(document.documentElement.hasAttribute(PAUSED_ATTRIBUTE)).toBe(true);
    expect(fake.pending()).toBe(0);

    env.state.visibility = "visible";
    env.changeVisibility();
    expect(document.documentElement.hasAttribute(PAUSED_ATTRIBUTE)).toBe(false);
    expect(fake.pending()).toBe(1);
  });

  test("stops beating while the window is unfocused", () => {
    const env = environment();
    const fake = fakeClock(BEAT_ROLLS);
    const motion = createBotMotion(window, fake.clock);
    motion.add(idleBot("look"));

    env.state.focused = false;
    window.dispatchEvent(new Event("blur"));
    expect(fake.pending()).toBe(0);

    env.state.focused = true;
    window.dispatchEvent(new Event("focus"));
    expect(fake.pending()).toBe(1);
  });

  test("never beats under reduced motion", () => {
    const env = environment();
    const fake = fakeClock(BEAT_ROLLS);
    const motion = createBotMotion(window, fake.clock);
    const bot = idleBot("look");

    env.state.reducedMotion = true;
    env.changeMotion();
    motion.add(bot);
    fake.advance(60_000);

    expect(bot.hasAttribute("data-beat")).toBe(false);
    expect(fake.pending()).toBe(0);
  });

  test("arms no timer until an idle bot mounts and drops it when the last one leaves", () => {
    environment();
    const fake = fakeClock(BEAT_ROLLS);
    const motion = createBotMotion(window, fake.clock);
    const bot = idleBot("stretch");
    expect(fake.pending()).toBe(0);

    motion.add(bot);
    fake.advance(IDLE_BEAT_MIN_GAP_MS);
    expect(bot.getAttribute("data-beat")).toBe("stretch");

    motion.remove(bot);
    expect(bot.hasAttribute("data-beat")).toBe(false);
    expect(fake.pending()).toBe(0);
  });
});
