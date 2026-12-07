import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import { asRecord } from "./json.ts";
import {
  COMPOSER,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import { SCROLLER, scrollState, tallPrompt } from "./scenariosAutoScroll.ts";

const SAMPLE_MS = 2_500;
const MIN_FRAMES = 60;
const AT_BOTTOM_PX = 32;
const ROUNDING_PX = 1;
const THEME_KEY = "scuttle.preferences.v1";
const FIVE_LINES = "First line\nSecond line\nThird line\nFourth line\nFifth line [slow:2]";

/**
 * Records, on every frame until `STOP_SAMPLER` reads them back, the transcript's offset and where
 * the turn that was last before the send sits on screen, so a dip that lasts a single frame shows.
 */
const START_SAMPLER = `(() => {
  const el = ${SCROLLER};
  const held = [...el.querySelectorAll("article[data-turn-id]")].at(-1);
  const samples = [];
  const tick = () => {
    samples.push({ t: performance.now(), top: el.scrollTop, end: el.scrollHeight - el.clientHeight - el.scrollTop, held: held.getBoundingClientRect().top });
    window.__sendSampler.raf = requestAnimationFrame(tick);
  };
  window.__sendSampler = { samples, raf: requestAnimationFrame(tick) };
  return { t: performance.now(), top: el.scrollTop, held: held.getBoundingClientRect().top, turns: el.querySelectorAll("article[data-turn-id]").length };
})()`;

/** The newest turn's prompt bubble and whether its reply has started streaming words. */
const NEWEST_TURN = `(() => {
  const el = ${SCROLLER};
  const newest = [...el.querySelectorAll("article[data-turn-id]")].at(-1);
  return {
    turns: el.querySelectorAll("article[data-turn-id]").length,
    prompt: newest?.querySelector("[data-user-bubble]")?.textContent.slice(0, 20) ?? "",
    replied: (newest?.querySelector(".response-prose")?.textContent.trim().length ?? 0) > 0,
  };
})()`;

const STOP_SAMPLER = `(() => {
  cancelAnimationFrame(window.__sendSampler.raf);
  return window.__sendSampler.samples;
})()`;

interface Sample {
  readonly t: number;
  readonly top: number;
  readonly end: number;
  readonly held: number;
}

const asSamples = (value: unknown): ReadonlyArray<Sample> =>
  (Array.isArray(value) ? value : []).map((raw) => {
    const sample = asRecord(raw, "sample");
    return {
      t: Number(sample.t),
      top: Number(sample.top),
      end: Number(sample.end),
      held: Number(sample.held),
    };
  });

/**
 * The lowest offset relative to where the view started, the biggest upward step between two
 * frames, and the furthest the previous turn ever moved down on screen in one frame. The scroll's
 * travel, the time from its first move to its first frame at the end and to its last move, and its
 * fastest frame describe the follow's pace.
 */
const measureDips = (start: Sample, samples: ReadonlyArray<Sample>) => {
  let minDeltaPx = 0;
  let worstStepPx = 0;
  let heldDropPx = 0;
  let fastestStepPx = 0;
  let movedFromMs = Number.NaN;
  let movedToMs = Number.NaN;
  let landedMs = Number.NaN;
  let previous = start;
  for (const sample of samples) {
    const stepPx = sample.top - previous.top;
    minDeltaPx = Math.min(minDeltaPx, sample.top - start.top);
    worstStepPx = Math.min(worstStepPx, stepPx);
    heldDropPx = Math.max(heldDropPx, sample.held - previous.held);
    fastestStepPx = Math.max(fastestStepPx, stepPx);
    if (Math.abs(stepPx) > ROUNDING_PX) {
      if (Number.isNaN(movedFromMs)) movedFromMs = previous.t;
      movedToMs = sample.t;
    }
    if (Number.isNaN(landedMs) && !Number.isNaN(movedFromMs) && sample.end <= ROUNDING_PX) {
      landedMs = sample.t;
    }
    previous = sample;
  }

  return {
    frames: samples.length,
    minDeltaPx,
    worstStepPx,
    heldDropPx,
    travelPx: Math.round((samples.at(-1)?.top ?? start.top) - start.top),
    landMs: Math.round(landedMs - movedFromMs),
    moveMs: Math.round(movedToMs - movedFromMs),
    fastestStepPx: Math.round(fastestStepPx),
    endDistancePx: samples.at(-1)?.end ?? Number.NaN,
  };
};

/** Sends `text` from the composer while sampling, and checks the transcript only moves down. */
const sendWithoutDip = async (ctx: ScenarioContext, label: string, text: string) => {
  const { page, check } = ctx;
  await typeInComposer(page, text);
  await Bun.sleep(300);
  const start = asRecord(await page.eval(START_SAMPLER), "sampler start");
  await page.press("Enter");
  await Bun.sleep(SAMPLE_MS);
  const newest = asRecord(await page.eval(NEWEST_TURN), "newest turn");
  check(
    `${label}: the send adds its turn and the reply streams while sampling`,
    Number(newest.turns) === Number(start.turns) + 1 &&
      text.startsWith(String(newest.prompt).slice(0, 10)) &&
      newest.replied === true,
    newest,
  );
  const dips = measureDips(
    { t: Number(start.t), top: Number(start.top), end: 0, held: Number(start.held) },
    asSamples(await page.eval(STOP_SAMPLER)),
  );
  ctx.note(`${label}: ${JSON.stringify({ initialTop: start.top, ...dips })}`);
  check(
    `${label}: on every frame through send, optimistic turn and streaming, scrollTop >= its start - 1px and the previous turn never moves down`,
    dips.frames >= MIN_FRAMES &&
      dips.minDeltaPx >= -ROUNDING_PX &&
      dips.worstStepPx >= -ROUNDING_PX &&
      dips.heldDropPx <= ROUNDING_PX,
    dips,
  );
  check(`${label}: the view ends pinned at the bottom`, dips.endDistancePx <= AT_BOTTOM_PX, dips);
};

const restAtBottom = async (ctx: ScenarioContext) => {
  await ctx.page.waitFor(
    `(() => { const el = ${SCROLLER}; return el.scrollHeight - el.scrollTop - el.clientHeight <= 1 && el.scrollHeight > el.clientHeight * 2; })()`,
    10_000,
  );
  await Bun.sleep(800);
};

const turn = async (ctx: ScenarioContext, threadId: string, prompt: string) => {
  await ctx.h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt });
  await waitForIdle(ctx.h, threadId);
};

/** Tall history, then a short last turn, so the last turn still holds its anchored reserve. */
const seedTurns = async (ctx: ScenarioContext, threadId: string, label: string) => {
  await turn(ctx, threadId, tallPrompt(`${label} 1`, 40));
  await turn(ctx, threadId, tallPrompt(`${label} 2`, 40));
  await turn(ctx, threadId, "Short");
};

const sendRound = async (ctx: ScenarioContext, threadId: string, label: string, text: string) => {
  await restAtBottom(ctx);
  await sendWithoutDip(ctx, label, text);
  await waitForIdle(ctx.h, threadId);
};

const threadSends = async (ctx: ScenarioContext) => {
  const { h, fx } = ctx;
  const threadId = await createThread(h, fx, tallPrompt("thread seed", 40));
  await waitForIdle(h, threadId);
  await seedTurns(ctx, threadId, "thread seed");
  await openThread(ctx, threadId);
  await sendRound(ctx, threadId, "Thread, one line", "Short follow up [slow:2]");
  await sendRound(ctx, threadId, "Thread, five lines", FIVE_LINES);
  await sendRound(ctx, threadId, "Thread, 30 lines", `${tallPrompt("tall send", 30)}\n[slow:2]`);
  await turn(ctx, threadId, tallPrompt("thread tall reply", 40));
  await sendRound(ctx, threadId, "Thread, five lines after a tall reply", FIVE_LINES);
  await ctx.shot("thread-after-send-obsidian");

  await ctx.page.eval(
    `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`,
  );
  await openThread(ctx, threadId);
  await sendRound(ctx, threadId, "Thread, five lines in Daylight", FIVE_LINES);
  await ctx.shot("thread-after-send-daylight");
  await ctx.page.eval(
    `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" }))`,
  );
};

const botSends = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const lead = await createAgent(h, fx, "Send Scroll Lead");
  const threadId = lead.primaryThreadId;
  await seedTurns(ctx, threadId, "bot seed");
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(COMPOSER, 15_000);
  await sendRound(ctx, threadId, "Bot, one line", "Short bot follow up [slow:2]");
  await sendRound(ctx, threadId, "Bot, five lines", FIVE_LINES);
  await turn(ctx, threadId, tallPrompt("bot tall reply", 40));
  await sendRound(ctx, threadId, "Bot, five lines after a tall reply", FIVE_LINES);
  await ctx.shot("bot-after-send-obsidian");

  await restAtBottom(ctx);
  await typeInComposer(page, `${tallPrompt("reading", 4)} [slow:4]`);
  await page.press("Enter");
  await Bun.sleep(600);
  await page.scrollBy(".scroll-fade-y:has(article[data-turn-id])", -900);
  await Bun.sleep(500);
  const reading = await scrollState(ctx);
  await Bun.sleep(1_500);
  const after = await scrollState(ctx);
  check(
    "A reader who scrolls up mid-reply stays where they are while it streams",
    Number(reading.distance) > 300 && Math.abs(Number(after.top) - Number(reading.top)) <= 1,
    { reading, after },
  );
  await waitForIdle(h, threadId);
};

const sendScroll: Scenario = {
  id: 83,
  name: "Sending a message scrolls straight down with no upward jump",
  run: async (ctx) => {
    await ctx.page.resize(1440, 900);
    await ctx.page.addInitScript(GPU_PROBE_STUB);
    await threadSends(ctx);
    await botSends(ctx);
  },
};

export const SEND_SCROLL_SCENARIOS: ReadonlyArray<Scenario> = [sendScroll];
