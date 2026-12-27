import type { Page } from "./cdpDriver.ts";
import { createAgent, waitForIdle } from "./fixtures.ts";
import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import { asRecord, isRecord } from "./json.ts";
import {
  COMPOSER,
  js,
  navigateClient,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const LONG_PURPOSE =
  "Keeps the release train moving: reads every open pull request each morning, sorts out which ones are ready, chases reviews that have gone quiet, and writes a short summary of what shipped and what is still waiting on someone.";

/** Long enough past the turn landing for the exit to finish on a loaded machine. */
const SAMPLE_MS = 1_000;
const FRAME_MS = 1_000 / 60;
/** The page's height engines paint at most this much in a 60Hz frame, and layout rounds by a pixel. */
const MAX_STEP_PX = 33;
const ROUNDING_PX = 1;
const INTRODUCE = `[...document.querySelectorAll("[data-reading-column] > header button:not([aria-label])")].find((b) => b.textContent.includes("Introduce"))`;

/** Records the bot header, its introduction and the first turn on every frame until read back. */
const START_INTRO_SAMPLER = `(() => {
  const header = document.querySelector("[data-reading-column] > header");
  const scroller = document.querySelector("[data-transcript-scroller]");
  const name = header.querySelector("h2");
  const avatar = header.querySelector("button");
  const purpose = header.querySelector("p");
  const introduce = ${INTRODUCE};
  const lit = (el) => {
    let opacity = 1;
    for (let at = el; at !== header; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
    return opacity;
  };
  const shownWidth = (el) => {
    let width = el.getBoundingClientRect().width;
    for (let at = el.parentElement; at !== header; at = at.parentElement) width = Math.min(width, at.getBoundingClientRect().width);
    return width;
  };
  const box = (el) => {
    if (!el?.isConnected) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, shownW: shownWidth(el), lit: lit(el) };
  };
  const frames = [];
  const sample = () => {
    frames.push({
      t: performance.now(),
      top: scroller.scrollTop,
      name: name.getBoundingClientRect().y,
      avatar: avatar.getBoundingClientRect().y,
      headerH: header.getBoundingClientRect().height,
      purpose: box(purpose),
      introduce: box(introduce),
      bubble: document.querySelector("article[data-turn-id]")?.getBoundingClientRect().y ?? null,
    });
  };
  const tick = () => { sample(); window.__intro.raf = requestAnimationFrame(tick); };
  window.__intro = { frames, raf: 0 };
  tick();
})()`;

const STOP_INTRO_SAMPLER = `(() => { cancelAnimationFrame(window.__intro.raf); return window.__intro.frames; })()`;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly shownW: number;
  readonly lit: number;
}

interface Frame {
  readonly t: number;
  readonly top: number;
  readonly name: number;
  readonly avatar: number;
  readonly headerH: number;
  readonly purpose: Box | null;
  readonly introduce: Box | null;
  readonly bubble: number | null;
}

const asBox = (raw: unknown): Box | null => {
  if (!isRecord(raw)) return null;
  const { x, y, w, h, shownW, lit } = raw;
  return {
    x: Number(x),
    y: Number(y),
    w: Number(w),
    h: Number(h),
    shownW: Number(shownW),
    lit: Number(lit),
  };
};

const readFrames = async (page: Page): Promise<ReadonlyArray<Frame>> => {
  const raw = await page.eval(STOP_INTRO_SAMPLER);
  return (Array.isArray(raw) ? raw : []).map((value) => {
    const frame = asRecord(value, "intro frame");
    return {
      t: Number(frame.t),
      top: Number(frame.top),
      name: Number(frame.name),
      avatar: Number(frame.avatar),
      headerH: Number(frame.headerH),
      purpose: asBox(frame.purpose),
      introduce: asBox(frame.introduce),
      bubble: frame.bubble === null ? null : Number(frame.bubble),
    };
  });
};

const steps = (values: ReadonlyArray<number>) =>
  values.slice(1).map((value, index) => value - (values[index] ?? value));
/** Steps normalized to 60Hz, so a frame a loaded machine drew late doesn't read as a jump. */
const pacedSteps = (samples: ReadonlyArray<{ readonly t: number; readonly v: number }>) =>
  samples.slice(1).map((sample, index) => {
    const previous = samples[index] ?? sample;
    const dt = Math.max(FRAME_MS, sample.t - previous.t);
    return ((sample.v - previous.v) * FRAME_MS) / dt;
  });
const spread = (values: ReadonlyArray<number>) =>
  values.length === 0 ? 0 : Math.max(...values) - Math.min(...values);
const present = <T>(values: ReadonlyArray<T | null>) =>
  values.filter((value): value is T => value !== null);

/** How far each part of the header moved while the introduction left. */
const measureExit = (frames: ReadonlyArray<Frame>) => {
  const boxes = [
    present(frames.map((f) => f.purpose)),
    present(frames.map((f) => f.introduce)),
  ].filter((list) => list.length > 0);
  const turnSamples = frames.flatMap((f) => (f.bubble === null ? [] : [{ t: f.t, v: f.bubble }]));
  const turnAt = turnSamples.map((s) => s.v);
  const litBoxes = boxes.flatMap((list) => {
    const last = list.at(-1);
    return last === undefined ? [] : [last.lit];
  });
  return {
    frames: frames.length,
    headPx: Math.max(
      spread(frames.map((f) => f.name)),
      spread(frames.map((f) => f.avatar)),
      spread(frames.map((f) => f.top)),
    ),
    introMovePx: Math.max(
      ...boxes.flatMap((list) => [
        spread(list.map((b) => b.x)),
        spread(list.map((b) => b.y)),
        spread(list.map((b) => b.w)),
        spread(list.map((b) => b.h)),
        spread(list.map((b) => b.shownW)),
      ]),
    ),
    litWhenRemoved: Math.max(...litBoxes),
    headerStepPx: Math.max(
      0,
      ...pacedSteps(frames.map((f) => ({ t: f.t, v: f.headerH }))).map(Math.abs),
    ),
    turnStepPx: Math.max(0, ...pacedSteps(turnSamples).map(Math.abs)),
    turnDownPx: Math.max(0, ...steps(turnAt)),
    gone: frames.at(-1)?.introduce === null && frames.at(-1)?.purpose === null,
    turnLanded: turnAt.length > 0,
  };
};

const openBot = async (ctx: ScenarioContext, name: string, purpose: string) => {
  const bot = await createAgent(ctx.h, ctx.fx, name, { purpose });
  await ctx.page.goto(ctx.url(`/bots/${bot.agentId}`));
  await ctx.page.waitForSelector(COMPOSER, 30_000);
  await ctx.page.waitFor(`${INTRODUCE} !== undefined`, 10_000);
  await Bun.sleep(800);
  return bot;
};

type Start = "send" | "introduce";

const recordExit = async (ctx: ScenarioContext, start: Start) => {
  const { page } = ctx;
  if (start === "send") await typeInComposer(page, "What is ready to ship today? [slow:1]");
  await Bun.sleep(300);
  await page.eval(START_INTRO_SAMPLER);
  if (start === "send") await page.press("Enter");
  else await page.eval(`${INTRODUCE}.click()`);
  await page.waitForSelector("article[data-turn-id]", 10_000);
  await Bun.sleep(SAMPLE_MS);
  return measureExit(await readFrames(page));
};

const checkExit = async (ctx: ScenarioContext, label: string, purpose: string, start: Start) => {
  const bot = await openBot(ctx, "Release Captain", purpose);
  const exit = await recordExit(ctx, start);
  ctx.note(`${label}: ${js(exit)}`);
  ctx.check(
    `${label}: the introduction is gone and the turn landed`,
    exit.gone && exit.turnLanded,
    exit,
  );
  ctx.check(
    `${label}: the avatar, name and scroll offset hold still`,
    exit.headPx <= ROUNDING_PX,
    exit,
  );
  ctx.check(
    `${label}: the introduction never moves, narrows or reflows, and fades out before it is removed`,
    exit.introMovePx <= ROUNDING_PX && exit.litWhenRemoved <= 0.05,
    exit,
  );
  ctx.check(
    `${label}: the header closes and the turn rides up in small steps, never back down`,
    exit.headerStepPx <= MAX_STEP_PX &&
      exit.turnStepPx <= MAX_STEP_PX &&
      exit.turnDownPx <= ROUNDING_PX,
    exit,
  );
  return bot;
};

/** Watches for any frame that shows a leaving box in the header while bots are opened. */
const WATCH_LEAVING = `(() => {
  window.__introLeaving = 0;
  new MutationObserver(() => {
    if (document.querySelector("[data-reading-column] > header [data-leaving]")) window.__introLeaving += 1;
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-leaving"] });
})()`;

const checkOpening = async (ctx: ScenarioContext, talked: string) => {
  const { page, check } = ctx;
  await page.addInitScript(
    `document.addEventListener("DOMContentLoaded", () => ${WATCH_LEAVING}, { once: true })`,
  );
  const fresh = await openBot(ctx, "Fresh Bot", LONG_PURPOSE);
  for (const id of [talked, fresh.agentId, talked]) await navigateClient(page, `/bots/${id}`);
  check(
    "Switching between a new bot and one with turns plays no exit",
    (await page.eval("window.__introLeaving")) === 0,
  );
  await page.goto(ctx.url(`/bots/${talked}`));
  await page.waitForSelector("article[data-turn-id]", 15_000);
  await Bun.sleep(500);
  check(
    "Opening a bot that already has turns plays no exit and shows no introduction",
    (await page.eval(`window.__introLeaving === 0 && ${INTRODUCE} === undefined`)) === true,
  );
};

const checkReduced = async (ctx: ScenarioContext) => {
  await ctx.page.emulateReducedMotion(true);
  const bot = await openBot(ctx, "Still Bot", LONG_PURPOSE);
  await typeInComposer(ctx.page, "What is ready to ship today?");
  await Bun.sleep(300);
  await ctx.page.eval(START_INTRO_SAMPLER);
  await ctx.page.press("Enter");
  await ctx.page.waitForSelector("article[data-turn-id]", 10_000);
  await Bun.sleep(SAMPLE_MS);
  const frames = await readFrames(ctx.page);
  const heights = new Set(frames.map((f) => Math.round(f.headerH)));
  const turnAt = present(frames.map((f) => f.bubble));
  ctx.check(
    "Reduced motion: the header swaps in one step and the turn lands where it stays",
    heights.size === 2 && turnAt.length > 0 && spread(turnAt) <= ROUNDING_PX,
    { heights: [...heights], turnSpreadPx: spread(turnAt) },
  );
  await waitForIdle(ctx.h, bot.primaryThreadId);
  await ctx.page.emulateReducedMotion(false);
};

const botIntro: Scenario = {
  id: 107,
  name: "A bot's introduction leaves quietly on its first turn",
  run: async (ctx) => {
    const { page } = ctx;
    await page.addInitScript(GPU_PROBE_STUB);
    await page.resize(1440, 900);
    const talked = await checkExit(ctx, "Long purpose, send", LONG_PURPOSE, "send");
    await checkExit(ctx, "Long purpose, Introduce", LONG_PURPOSE, "introduce");
    await checkExit(ctx, "No purpose, send", "", "send");
    await page.resize(420, 900);
    await checkExit(ctx, "Narrow, send", LONG_PURPOSE, "send");
    await checkExit(ctx, "Narrow, Introduce", LONG_PURPOSE, "introduce");
    await page.resize(1440, 900);
    await checkReduced(ctx);
    await checkOpening(ctx, talked.agentId);
  },
};

export const BOT_INTRO_SCENARIOS: ReadonlyArray<Scenario> = [botIntro];
