import { checkEnd, recordEnd } from "./chatEndProbe.ts";
import {
  createAgent,
  createThread,
  getThreadDetail,
  turnsOf,
  waitForIdle,
  waitForRunning,
} from "./fixtures.ts";
import { getNumber, getString, type JsonRecord, records } from "./json.ts";
import {
  COMPOSER,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
  typeInComposer,
} from "./scenarioKit.ts";
import { tallPrompt } from "./scenariosAutoScroll.ts";

const TRANSCRIPT = `document.querySelector("[data-reading-column]")`;
const BANNER = "[data-compacting-banner]";
const THEME_KEY = "scuttle.preferences.v1";
const SETTLE_MS = 900;
const STILL_PX = 1;
/** Less than any turn holds, so the next one that ends compacts the chat. */
const LOW_BUDGET_TOKENS = 100;

/** Lets a scenario deliver a push event the fake provider has no way to cause. */
const SOCKET_PUSH = `(() => {
  const Native = window.WebSocket;
  const open = new Set();
  window.__pushEvent = (event) => {
    for (const socket of open) socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
  };
  window.WebSocket = class extends Native {
    constructor(url, protocols) {
      super(url, protocols);
      if (new URL(String(url), location.href).pathname !== "/ws") return;
      open.add(this);
      this.addEventListener("close", () => open.delete(this));
    }
  };
})()`;

/**
 * On every frame: how many places in the transcript say the chat compacts, and where the last
 * prompt sits on screen, which only a layout jump would move while nothing else changes.
 */
const START_SIGNS = `(() => {
  const frames = [];
  let running = true;
  const opacityOf = (node) => {
    let value = 1;
    for (let el = node; el; el = el.parentElement) value *= Number(getComputedStyle(el).opacity);
    return value;
  };
  const tick = () => {
    if (!running) return;
    const column = document.querySelector("[data-reading-column]");
    if (column) {
      const texts = [];
      const walker = document.createTreeWalker(column, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!/Compacting (context|session)/.test(text.textContent)) continue;
        if (text.parentElement.closest(".sr-only") || opacityOf(text.parentElement) < 0.05) continue;
        texts.push(text);
      }
      const bubbles = column.querySelectorAll("[data-user-bubble]");
      frames.push({ signs: texts.length, prompt: bubbles[bubbles.length - 1].getBoundingClientRect().top });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__signs = { stop: () => { running = false; return frames; } };
})()`;

const recordSigns = async (
  ctx: ScenarioContext,
  label: string,
  act: () => Promise<unknown>,
  settleMs = SETTLE_MS,
) => {
  const { page, check } = ctx;
  await page.eval(START_SIGNS);
  checkEnd(ctx, label, await recordEnd(page, act, settleMs));
  const frames = records(await page.eval("window.__signs.stop()"), "sign frames");
  const signs = frames.map((frame) => getNumber(frame, "signs", "frame"));
  const prompts = frames.map((frame) => getNumber(frame, "prompt", "frame"));
  check(`${label}: at most one indicator shows on any frame`, Math.max(...signs) <= 1, signs);
  return { last: signs.at(-1), promptDriftPx: Math.max(...prompts) - Math.min(...prompts) };
};

const compactionStep = async (ctx: ScenarioContext, threadId: string) => {
  const turn = turnsOf(await getThreadDetail(ctx.h, threadId)).at(-1) ?? {};
  const startedAt = new Date().toISOString();
  return (status: "running" | "completed" | "failed") => {
    const event: JsonRecord = {
      kind: "turn.activity",
      activity: {
        id: `e2e-compaction-${startedAt}`,
        turnId: getString(turn, "id", "turn"),
        threadId,
        kind: "compaction",
        label: "Compacted context",
        activeLabel: "Compacting context",
        status,
        startedAt,
      },
    };
    return ctx.page.eval(`window.__pushEvent(${js(event)})`);
  };
};

const ANNOUNCED = `[...document.querySelectorAll('[role="status"], [aria-live]')].filter((el) => /Compacting/.test(el.textContent)).length`;
const WORK_HEAD_OPACITY = `getComputedStyle([...document.querySelectorAll("[data-work-head]")].at(-1)).opacity`;

const appearsInPlace = async (ctx: ScenarioContext, label: string, act: () => Promise<unknown>) => {
  const { last, promptDriftPx } = await recordSigns(ctx, label, act);
  ctx.check(`${label}: the one indicator shows`, last === 1, last);
  ctx.check(`${label}: nothing around it moves`, promptDriftPx <= STILL_PX, promptDriftPx);
};

const givesWayToWork = async (ctx: ScenarioContext, label: string, act: () => Promise<unknown>) => {
  const { last, promptDriftPx } = await recordSigns(ctx, label, act);
  ctx.check(`${label}: the indicator is gone`, last === 0, last);
  ctx.check(`${label}: nothing around it moves`, promptDriftPx <= STILL_PX, promptDriftPx);
  const opacity = await ctx.page.eval(WORK_HEAD_OPACITY);
  ctx.check(`${label}: the working row is back`, opacity === "1", opacity);
};

const setTheme = (ctx: ScenarioContext, theme: "daylight" | "obsidian") =>
  ctx.page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: ${js(theme)} }))`);

const midTurn = (motion: "smooth" | "reduced", id: number): Scenario => ({
  id,
  name: `A turn that compacts shows one indicator in place of its working row (${motion} motion)`,
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.addInitScript(SOCKET_PUSH);
    await page.emulateReducedMotion(motion === "reduced");
    const threadId = await createThread(h, fx, tallPrompt("seed", 40));
    await waitForIdle(h, threadId);
    await openThread(ctx, threadId);
    await setTheme(ctx, motion === "reduced" ? "daylight" : "obsidian");
    await openThread(ctx, threadId);

    await typeInComposer(page, "Work through it [slow:30]");
    await page.press("Enter");
    await waitForRunning(h, threadId);
    // The sidebar previews other threads' replies, so only this transcript shows the reply is here.
    await page.waitFor(`${TRANSCRIPT}?.innerText.includes("tick 2")`, 10_000);
    const first = await compactionStep(ctx, threadId);
    await appearsInPlace(ctx, "start", () => first("running"));
    const announced = await page.eval(ANNOUNCED);
    check("It is announced to screen readers once", announced === 1, announced);
    await ctx.shot("compacting");
    await givesWayToWork(ctx, "finish", () => first("completed"));
    await ctx.shot("after");

    const second = await compactionStep(ctx, threadId);
    await appearsInPlace(ctx, "start again", () => second("running"));
    await givesWayToWork(ctx, "failure", () => second("failed"));

    const third = await compactionStep(ctx, threadId);
    await third("running");
    await page.waitForSelector(BANNER);
    await page.click('button[aria-label="Stop running turn"]');
    check(
      "Stopping the turn takes the indicator away",
      await succeeds(page.waitForGone(BANNER, 5_000)),
    );
    await waitForIdle(h, threadId);
    await ctx.shot("stopped");
  },
});

const botCompaction: Scenario = {
  id: 104,
  name: "A bot chat shows one indicator through automatic and manual compaction and a reload",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const bot = await createAgent(h, fx, "Compacting Bot");
    const threadId = bot.primaryThreadId;
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: tallPrompt("bot", 40) });
    await waitForIdle(h, threadId);
    await h.apiOk("PATCH", `/api/threads/${threadId}`, { compactAtTokens: LOW_BUDGET_TOKENS });
    await page.goto(ctx.url(`/bots/${bot.agentId}`));
    await page.waitForSelector(COMPOSER, 15_000);
    await Bun.sleep(800);

    await typeInComposer(page, "Fill the context [slow:1]");
    const automatic = await recordSigns(ctx, "automatic", async () => {
      await page.press("Enter");
      await page.waitForSelector(BANNER, 10_000);
    });
    check("automatic: the one indicator shows", automatic.last === 1, automatic.last);
    await page.goto(ctx.url(`/bots/${bot.agentId}`));
    check(
      "A reload mid-compaction shows the indicator again",
      await succeeds(page.waitForSelector(BANNER, 5_000)),
    );
    await ctx.shot("reloaded");
    await page.waitForGone(BANNER, 10_000);

    await h.apiOk("PATCH", `/api/threads/${threadId}`, { compactAtTokens: null });
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "Say hello" });
    await waitForIdle(h, threadId);
    await Bun.sleep(800);
    await typeInComposer(page, "/compact");
    await Bun.sleep(300);
    const manual = await recordSigns(
      ctx,
      "manual",
      async () => {
        await page.press("Enter");
        if (!(await succeeds(page.waitForSelector(BANNER, 1_000)))) await page.press("Enter");
        await page.waitForSelector(BANNER, 5_000);
        await Bun.sleep(1_000);
        await ctx.shot("manual");
        await page.waitForGone(BANNER, 10_000);
      },
      1_500,
    );
    check("manual: the indicator is gone once it ends", manual.last === 0, manual.last);
  },
};

export const COMPACTION_SCENARIOS: ReadonlyArray<Scenario> = [
  midTurn("smooth", 102),
  midTurn("reduced", 103),
  botCompaction,
];
