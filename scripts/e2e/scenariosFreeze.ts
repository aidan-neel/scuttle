import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asArray, asNumber, asRecord } from "./json.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { runawayRenders } from "./runawayRender.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Hide live crew rail"]';
const RAIL = "[data-crew-rail]";
const COLLAPSE = 'aside [data-sidebar-toggle="collapse"]';
const EXPAND = '[data-sidebar-toggle="expand"]';

// 105% browser zoom on a 125% Windows display: the fractional ratio that rounds scroll offsets.
const DEVICE_SCALE = 1.3125;
const SEEDED_TURNS = 8;
const IDLE_WINDOW_MS = 400;
const MAX_IDLE_RAF = 6;
const MAX_LONG_TASK_MS = 250;
const TOGGLE_ROUNDS = 3;
const AT_END_PX = 32;

const FREEZE_PROBE = `(() => {
  const state = { longTasks: [], raf: 0, scrolls: 0 };
  window.__freezeProbe = state;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) state.longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => {
    state.raf += 1;
    return raf(callback);
  };
  addEventListener("scroll", () => { state.scrolls += 1; }, { capture: true, passive: true });
})()`;

const IDLE_WINDOW = `new Promise((resolve) => {
  const state = window.__freezeProbe;
  const scroller = document.querySelector(${js(TRANSCRIPT_SCROLLER)});
  const raf = state.raf;
  const scrolls = state.scrolls;
  const top = scroller?.scrollTop ?? 0;
  setTimeout(() => resolve({
    raf: state.raf - raf,
    scrolls: state.scrolls - scrolls,
    drift: (scroller?.scrollTop ?? 0) - top,
  }), ${IDLE_WINDOW_MS});
})`;

const REPLY = Array.from({ length: 6 }, (_, i) =>
  [
    `## Step ${i + 1}: drain the outbox`,
    "The sync worker batches thread, issue and settings writes, retries a failed batch with backoff, and records every attempt so a reader can trace why a write landed late.",
    "- Keep each retry in its original order.\n- Park a batch that keeps failing until the next reconnect.\n- Log the attempt count with the batch id.",
    "```ts\nconst drained = await outbox.drain({ maxBatch: 64, backoffMs: [250, 1000, 4000] });\n```",
  ].join("\n\n"),
).join("\n\n");

const longTasksSince = async (ctx: ScenarioContext, since: number) => {
  const raw = asArray(await ctx.page.eval("window.__freezeProbe.longTasks"), "longTasks");
  return raw
    .map((entry, i) => asArray(entry, `longTasks[${i}]`).map((n) => asNumber(n, "longTask")))
    .filter(([start]) => (start ?? 0) >= since)
    .map(([, duration]) => Math.round(duration ?? 0));
};

const now = async (ctx: ScenarioContext) =>
  asNumber(await ctx.page.eval("performance.now()"), "now");

const settle = () => Bun.sleep(350);

const toggleSidebar = async (ctx: ScenarioContext) => {
  for (let round = 0; round < TOGGLE_ROUNDS; round += 1) {
    await ctx.page.click(COLLAPSE);
    await ctx.page.waitForSelector(EXPAND, 5_000);
    await settle();
    await ctx.page.click(EXPAND);
    await ctx.page.waitForSelector(COLLAPSE, 5_000);
    await settle();
  }
};

const toggleRail = async (ctx: ScenarioContext) => {
  for (let round = 0; round < TOGGLE_ROUNDS; round += 1) {
    await ctx.page.click(SHOW_RAIL);
    await ctx.page.waitForSelector(RAIL, 5_000);
    await settle();
    await ctx.page.click(HIDE_RAIL);
    await ctx.page.waitForGone(RAIL, 5_000);
    await settle();
  }
};

const watchLongTasks = async (ctx: ScenarioContext, what: string, act: () => Promise<void>) => {
  const since = await now(ctx);
  await act();
  const tasks = await longTasksSince(ctx, since);
  const worst = Math.max(0, ...tasks);
  ctx.note(`LONGTASK ${what}: ${tasks.length} long tasks, worst ${worst}ms`);
  ctx.check(
    `${what} never blocks the main thread over ${MAX_LONG_TASK_MS}ms`,
    worst <= MAX_LONG_TASK_MS,
    tasks,
  );
};

const seedLongThread = async (ctx: ScenarioContext, prompt: string) => {
  const lead = await createAgent(ctx.h, ctx.fx, "Freeze Lead");
  for (let turn = 0; turn < SEEDED_TURNS; turn += 1) {
    await ctx.h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt });
    await waitForIdle(ctx.h, lead.primaryThreadId);
  }
  return lead;
};

const freezeAudit: Scenario = {
  id: 95,
  name: "Freeze audit: fractional DPI and reduced motion stay idle; toggles never block or loop",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const replyPath = NodePath.join(h.tempRoot, "freeze-reply.md");
    NodeFS.writeFileSync(replyPath, REPLY);
    const lead = await seedLongThread(ctx, `Write the plan [paste:${replyPath}]`);

    await page.addInitScript(FREEZE_PROBE);
    await page.resize(1280, 800, DEVICE_SCALE);
    await page.emulateReducedMotion(true);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.bringToFront();
    await page.waitForSelector(COMPOSER, 20_000);
    await page.waitFor(
      `document.querySelectorAll("article[data-turn-id]").length >= ${SEEDED_TURNS}`,
      20_000,
    );
    const media = asRecord(
      await page.eval(
        `({ dpr: devicePixelRatio, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches })`,
      ),
      "media",
    );
    check("The page renders at a fractional device pixel ratio", media.dpr === DEVICE_SCALE, media);
    check("The page reports reduced motion", media.reduced === true, media);

    await page.eval(
      `(() => { const el = document.querySelector(${js(TRANSCRIPT_SCROLLER)}); el.scrollTop = el.scrollHeight; })()`,
    );
    await Bun.sleep(600);
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
      prompt: `Append the follow-up [paste:${replyPath}] [slow:3]`,
    });
    await waitForRunning(h, lead.primaryThreadId);
    await waitForIdle(h, lead.primaryThreadId);
    await Bun.sleep(1_500);
    await ctx.shot("streamed-fractional-dpi");

    const distance = asNumber(
      await page.eval(
        `(() => { const el = document.querySelector(${js(TRANSCRIPT_SCROLLER)}); return el.scrollHeight - el.scrollTop - el.clientHeight; })()`,
      ),
      "distance",
    );
    check("The transcript rests at its end after streaming", distance <= AT_END_PX, { distance });
    const idle = asRecord(await page.eval(IDLE_WINDOW), "idle");
    ctx.note(`IDLE ${JSON.stringify({ windowMs: IDLE_WINDOW_MS, ...idle })}`);
    check(
      `An idle transcript schedules at most ${MAX_IDLE_RAF} animation frames in ${IDLE_WINDOW_MS}ms`,
      asNumber(idle.raf, "raf") <= MAX_IDLE_RAF,
      idle,
    );
    check("An idle transcript never scrolls itself", idle.scrolls === 0 && idle.drift === 0, idle);

    await watchLongTasks(ctx, "Collapsing and expanding the sidebar", () => toggleSidebar(ctx));
    await watchLongTasks(ctx, "Opening and closing the crew rail", () => toggleRail(ctx));
    const settled = asRecord(await page.eval(IDLE_WINDOW), "idle after toggles");
    check(
      `After the toggles the page schedules at most ${MAX_IDLE_RAF} frames in ${IDLE_WINDOW_MS}ms`,
      asNumber(settled.raf, "raf") <= MAX_IDLE_RAF,
      settled,
    );
    const runaway = runawayRenders(page);
    check("React never reports Maximum update depth exceeded", runaway.length === 0, runaway);
    await ctx.shot("end");
  },
};

export const FREEZE_SCENARIOS: ReadonlyArray<Scenario> = [freezeAudit];
