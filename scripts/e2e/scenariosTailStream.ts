import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";
import { delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const SENTENCE =
  "The bench reran every flaky suite on its own worktree and kept a log of each retry so the next run can skip what already passed. ";

const SAMPLE_TAIL = `(() => {
  const scroller = document.querySelector('[class*="@container/transcript"]');
  const state = { frames: 0, hidden: 0, overlaps: [], steps: [], gaps: [], running: true };
  const ys = [];
  const contentY = (rect) => rect.top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  const textBottom = (prose) => {
    const range = document.createRange();
    range.selectNodeContents(prose);
    const lines = [...range.getClientRects()].filter((r) => r.height > 0);
    const bottom = Math.max(...lines.map((r) => r.bottom));
    let clip = Infinity;
    for (let node = prose; node && node !== scroller; node = node.parentElement) {
      if (getComputedStyle(node).overflowY !== "visible") clip = Math.min(clip, node.getBoundingClientRect().bottom);
    }
    return Math.min(bottom, clip);
  };
  const tick = () => {
    if (!state.running) return;
    const articles = document.querySelectorAll("article[data-turn-id]");
    const prose = articles[articles.length - 1]?.querySelector(".response-prose");
    const row = document.querySelector("[data-bot-tail] > :not([data-leaving])");
    if (prose && row && row.getBoundingClientRect().height > 0) {
      state.frames += 1;
      const rowRect = row.getBoundingClientRect();
      const gap = rowRect.top - textBottom(prose);
      state.gaps.push(Math.round(gap));
      const shown = Number(getComputedStyle(row.closest("[data-bot-tail]")).opacity) > 0.05;
      if (!shown) state.hidden += 1;
      else if (gap < 0) state.overlaps.push(Math.round(gap));
      ys.push(contentY(rowRect));
      const d = ys.slice(-4).map((v, i, a) => (i === 0 ? 0 : v - a[i - 1])).slice(1);
      if (d.length === 3 && Math.abs(d[1]) > 8 && Math.abs(d[0]) < 1 && Math.abs(d[2]) < 1) state.steps.push(Math.round(d[1]));
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__tailSample = { stop: () => { state.running = false; return state; } };
})()`;

const list = (value: unknown) => (Array.isArray(value) ? value.map(Number) : []);

const REPLY_AT_REST = `(() => {
  const articles = document.querySelectorAll("article[data-turn-id]");
  const box = articles[articles.length - 1]?.querySelector(".response-prose")?.parentElement;
  return box ? box.style.height + "|" + box.style.overflowY : "missing";
})()`;

const streamUnderTail = async (ctx: ScenarioContext, threadId: string, label: string) => {
  const { h, page, check } = ctx;
  const replyPath = NodePath.join(h.tempRoot, `tail-stream-${label}.md`);
  NodeFS.writeFileSync(replyPath, SENTENCE.repeat(5));
  await page.eval(SAMPLE_TAIL);
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, {
    prompt: `Write it up [stream:${replyPath}]`,
  });
  await waitForRunning(h, threadId);
  await waitForIdle(h, threadId, 60_000);
  await Bun.sleep(1_500);
  const result = asRecord(await page.eval("window.__tailSample.stop()"), "tail");
  const gaps = list(result.gaps);
  const overlaps = list(result.overlaps);
  const steps = list(result.steps);
  ctx.note(
    `TAIL ${label} ${JSON.stringify({ frames: result.frames, hidden: result.hidden, overlaps: overlaps.length, steps, minGap: Math.min(...gaps), maxGap: Math.max(...gaps) })}`,
  );
  await ctx.shot(label);
  check(
    `${label}: the tail was sampled under the streaming reply`,
    Number(result.frames) > 120,
    result.frames,
  );
  check(
    `${label}: the tail never overlaps the reply's last line`,
    overlaps.length === 0,
    overlaps.slice(0, 10),
  );
  check(`${label}: the tail never steps down in one frame`, steps.length === 0, steps);
};

const tailFollowsStream: Scenario = {
  id: 69,
  name: "The live tail rides under a streaming reply without overlapping or stepping",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Tail Lead");
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
    await waitForIdle(h, lead.primaryThreadId);

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(1_000);
    await streamUnderTail(ctx, lead.primaryThreadId, "fresh-tail");
    await waitForIdle(h, lead.primaryThreadId, 60_000);
    await Bun.sleep(600);
    check(
      "A streamed reply has no inline height or clip at rest",
      (await page.eval(REPLY_AT_REST)) === "|",
      await page.eval(REPLY_AT_REST),
    );

    await delegateFromCaptain(ctx, lead, "Watch the cache", "Watch it [slow:60]");
    await page.waitForSelector("[data-bot-tail] [data-crew-workers]", 15_000);
    await Bun.sleep(800);
    await streamUnderTail(ctx, lead.primaryThreadId, "showing-tail");
  },
};

const workerLink = (threadId: string) => `[data-bot-tail] [data-waiting-worker=${js(threadId)}] a`;

const focusSurvivesSummary: Scenario = {
  id: 70,
  name: "A focused worker link in the live tail keeps focus when the waiting line changes",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Focus Lead");
    const asker = await delegateFromCaptain(ctx, lead, "Drop the fixture", "Look at the fixture");
    await settleCrew(ctx, asker);
    await waitForIdle(h, lead.primaryThreadId, 60_000);
    const watcher = await delegateFromCaptain(ctx, lead, "Watch the cache", "Watch it [slow:120]");

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(workerLink(watcher.childThreadId), 20_000);
    await page.eval(`document.querySelector(${js(workerLink(watcher.childThreadId))}).focus()`);
    const focusedLink = `document.activeElement === document.querySelector(${js(workerLink(watcher.childThreadId))})`;
    check("The worker link takes focus", (await page.eval(focusedLink)) === true);

    await ctx.h.apiOk("PATCH", `/api/threads/${asker.childThreadId}`, {
      runtimeMode: "approval-required",
    });
    await ctx.h.apiOk("POST", `/api/delegations/${asker.delegationId}/messages`, {
      message: "Run the tests before the push [permission]",
    });
    await page.waitForSelector(workerLink(asker.childThreadId), 20_000);
    await page.waitForSelector("[data-bot-tail] [data-crew-ask]", 20_000);
    await Bun.sleep(600);
    await ctx.shot("summary-changed");
    check(
      "Focus stays on the same worker's link after the summary changes",
      (await page.eval(focusedLink)) === true,
      await page.eval("document.activeElement?.outerHTML.slice(0, 160) ?? null"),
    );
  },
};

export const TAIL_STREAM_SCENARIOS: ReadonlyArray<Scenario> = [
  tailFollowsStream,
  focusSurvivesSummary,
];
