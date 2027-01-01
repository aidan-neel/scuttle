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
const COLLAPSE = '[data-sidebar-toggle="collapse"]';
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
  const state = { longTasks: [], raf: 0, scrolls: 0, inheritedTransitions: 0 };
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
  addEventListener("transitionrun", (event) => {
    if (event.propertyName === "visibility") state.inheritedTransitions += 1;
  }, { capture: true, passive: true });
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

const CANVAS = "[data-workspace-canvas]";
const RIGHT_EDGE_DRIFT_PX = 1.5;
const MONOTONIC_TOLERANCE_PX = 2;

const assertNoSidebarLayoutShift = async (ctx: ScenarioContext) => {
  await ctx.page.emulateReducedMotion(false);
  const runToggle = async (label: string, selector: string, direction: "left" | "right") => {
    await ctx.page.eval(`(() => {
      const canvas = document.querySelector(${js(CANVAS)});
      const composer = document.querySelector(${js(COMPOSER)});
      window.__shiftSamples = [];
      window.__shiftStop = false;
      const sample = () => {
        if (canvas && composer) {
          window.__shiftSamples.push({
            right: canvas.getBoundingClientRect().right,
            transform: getComputedStyle(canvas).transform,
            composerLeft: composer.getBoundingClientRect().left,
          });
        }
        if (!window.__shiftStop) requestAnimationFrame(sample);
      };
      sample();
    })()`);
    await ctx.page.click(selector);
    await Bun.sleep(450);
    const result = asRecord(
      await ctx.page.eval(`(() => {
        window.__shiftStop = true;
        const samples = window.__shiftSamples ?? [];
        const rights = samples.map((s) => s.right);
        const rightDrift = rights.length ? Math.max(...rights) - Math.min(...rights) : 0;
        const transformed = samples.some((s) => s.transform !== "none");
        const xs = samples.map((s) => s.composerLeft);
        let maxReversal = 0;
        for (let i = 1; i < xs.length; i += 1) {
          const delta = xs[i] - xs[i - 1];
          const wrongWay = ${js(direction)} === "left" ? delta : -delta;
          if (wrongWay > maxReversal) maxReversal = wrongWay;
        }
        return { frames: samples.length, rightDrift, transformed, maxReversal };
      })()`),
      `${label} shift samples`,
    );
    ctx.check(
      `${label} keeps canvas right edge pinned without transform or composer reversal`,
      asNumber(result.rightDrift, "rightDrift") <= RIGHT_EDGE_DRIFT_PX &&
        result.transformed === false &&
        asNumber(result.maxReversal, "maxReversal") <= MONOTONIC_TOLERANCE_PX,
      result,
    );
  };

  await runToggle("Sidebar collapse", COLLAPSE, "left");
  await runToggle("Sidebar expand", EXPAND, "right");
  await ctx.page.emulateReducedMotion(true);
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

const seedLongThread = async (ctx: ScenarioContext, name: string, prompt: string) => {
  const lead = await createAgent(ctx.h, ctx.fx, name);
  for (let turn = 0; turn < SEEDED_TURNS; turn += 1) {
    await ctx.h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt });
    await waitForIdle(ctx.h, lead.primaryThreadId);
  }
  return lead;
};

const switchBetweenBots = async (
  ctx: ScenarioContext,
  firstAgentId: string,
  secondAgentId: string,
) => {
  for (let round = 0; round < TOGGLE_ROUNDS; round += 1) {
    await ctx.page.click(`[data-agent-row=${js(secondAgentId)}]`);
    await ctx.page.waitFor(
      `location.pathname === ${js(`/bots/${secondAgentId}`)} && document.querySelectorAll("article[data-turn-id]").length >= ${SEEDED_TURNS}`,
      10_000,
    );
    await ctx.page.click(`[data-agent-row=${js(firstAgentId)}]`);
    await ctx.page.waitFor(
      `location.pathname === ${js(`/bots/${firstAgentId}`)} && document.querySelectorAll("article[data-turn-id]").length >= ${SEEDED_TURNS}`,
      10_000,
    );
  }
};

const freezeAudit: Scenario = {
  id: 95,
  name: "Freeze audit: fractional DPI and reduced motion stay idle; toggles never block or loop",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const replyPath = NodePath.join(h.tempRoot, "freeze-reply.md");
    NodeFS.writeFileSync(replyPath, REPLY);
    const lead = await seedLongThread(ctx, "Freeze Lead", `Write the plan [paste:${replyPath}]`);
    const peer = await seedLongThread(ctx, "Freeze Peer", `Write the plan [paste:${replyPath}]`);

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
    const inheritedTransitions = asNumber(
      await page.eval("window.__freezeProbe.inheritedTransitions"),
      "inheritedTransitions",
    );
    check(
      "Hiding the sidebar under reduced motion starts no transition on its descendants",
      inheritedTransitions === 0,
      { inheritedTransitions },
    );
    await assertNoSidebarLayoutShift(ctx);
    await watchLongTasks(ctx, "Switching between heavy bot threads", () =>
      switchBetweenBots(ctx, lead.agentId, peer.agentId),
    );
    const canvasClearance = await ctx.page.eval(
      `document.querySelector(${js(CANVAS)})?.style.getPropertyValue("--composer-dock-clearance") ?? ""`,
    );
    check("ComposerDock scopes its clearance inside the rail container", canvasClearance === "", {
      canvasClearance,
    });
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
