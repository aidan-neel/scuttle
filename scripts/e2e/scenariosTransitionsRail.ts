import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  createAgent,
  getThreadDetail,
  threadStatus,
  waitForIdle,
  waitForRunning,
} from "./fixtures.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { js } from "./scenarioKit.ts";
import { type Matrix, openBot, transition } from "./transitionMatrix.ts";
import { type FrameWatch, startFrameWatch, stopFrameWatch } from "./transitionProbe.ts";

const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const RAIL = "[data-crew-rail]";

const LONG_REPLY = Array.from(
  { length: 14 },
  (_, i) =>
    `Section ${i + 1}. The sync worker batches thread, issue and settings writes, retries a failed batch with backoff, and records every attempt so a reader can trace why a write landed late. Each retry keeps its original order, and a batch that keeps failing parks in the outbox until the next reconnect drains it.`,
).join("\n\n");

const STREAMING_FOR_S = 14;

const watchLabel = (edge: "top" | "bottom" | null, paced: boolean) => {
  if (edge === null) return "no paragraph jumps";
  return paced
    ? `the paragraph the reader is on keeps its ${edge} still and no paragraph jumps`
    : `the paragraph the reader is on keeps its ${edge} still`;
};

/**
 * The paragraph the reader is on, the lowest one fully in view when the change starts, keeps
 * `edge` on screen within 2px: its top partway up the reply, its bottom at the transcript's end,
 * where the end stays put. With `paced`, no paragraph in view moves more than 40px between two
 * frames either, however long the frame took, the way the matrix counts a step out of rest. With
 * no `edge`, as at the end of a reply that still grows, only the pace is held.
 */
const readerParagraphStill = (edge: "top" | "bottom" | null, paced: boolean): FrameWatch => ({
  label: watchLabel(edge, paced),
  motionOnly: false,
  source: `(() => {
    const BLOCKS = "article[data-turn-id] .response-prose :is(p, li, pre, h1, h2, h3, blockquote)";
    const last = new Map();
    let line = null;
    let base = 0;
    let reported = 0;
    return () => {
      const scroller = document.querySelector(${js(TRANSCRIPT_SCROLLER)});
      if (scroller === null) return { seen: false, problem: null };
      const view = scroller.getBoundingClientRect();
      let problem = null;
      for (const block of scroller.querySelectorAll(BLOCKS)) {
        const r = block.getBoundingClientRect();
        const shown = r.bottom > view.top && r.top < view.bottom;
        const was = last.get(block);
        last.set(block, shown ? r.top : null);
        if (!${paced} || !shown || was === undefined || was === null) continue;
        if (Math.abs(r.top - was) > 40 && problem === null) {
          problem = "a paragraph jumped " + (r.top - was).toFixed(1) + "px in one frame";
        }
      }
      if (${edge === null}) return { seen: last.size > 0, problem };
      if (line === null) {
        line = [...scroller.querySelectorAll(BLOCKS)].findLast((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 0 && r.top >= view.top && r.bottom <= view.bottom;
        }) ?? null;
        if (line === null) return { seen: false, problem };
        base = line.getBoundingClientRect()[${js(edge)}];
      }
      if (!line.isConnected) return { seen: false, problem: "the reader's paragraph left the page" };
      const moved = line.getBoundingClientRect()[${js(edge)}] - base;
      if (problem === null && Math.abs(moved) > 2 && Math.abs(moved) >= reported + 10) {
        reported = Math.abs(moved);
        problem = "the reader's paragraph ${edge} moved " + moved.toFixed(1) + "px";
      }
      return { seen: true, problem };
    };
  })()`,
});

const restsAtEnd = `(() => {
  const box = document.querySelector(${js(TRANSCRIPT_SCROLLER)});
  return box !== null && box.scrollHeight - box.clientHeight - box.scrollTop <= 1;
})()`;

/** A long reply the rail rewraps: settled, or one still streaming, with its thread to ask. */
interface Reply {
  readonly kind: string;
  readonly streaming: { readonly threadId: string } | null;
}

/** Holds the reader's paragraph to its watch while `toggle` runs the matrix over the change. */
const watchedToggle = async (
  ctx: Matrix,
  title: string,
  watch: FrameWatch | null,
  toggle: () => Promise<void>,
) => {
  if (watch === null) {
    await transition(ctx, title, toggle, { settlesOnce: true });
    return;
  }
  const name = ctx.reduced ? `Reduced motion · ${title}` : title;
  await startFrameWatch(ctx.page, watch);
  await transition(ctx, title, toggle, { settlesOnce: true });
  const report = await stopFrameWatch(ctx.page);
  const detail = report.seen === 0 ? ["never caught the change mid-way"] : report.problems;
  const ok = report.seen > 0 && report.problems.length === 0;
  ctx.check(`${name}: ${watch.label}`, ok, detail);
  if (!ok) ctx.failures.push(`${name} | ${watch.label} | worst: ${detail[0]}`);
};

/**
 * One rail toggle over the reply, held to the matrix's rules and to the reader's paragraph. A
 * reply that still streams grows under the reader at the end, so there only the pace is held,
 * and a check first confirms it still streams.
 */
const toggleOver = async (
  ctx: Matrix,
  title: string,
  atEnd: boolean,
  reply: Reply,
  toggle: () => Promise<void>,
) => {
  const name = ctx.reduced ? `Reduced motion · ${title}` : title;
  if (reply.streaming !== null) {
    const status = threadStatus(await getThreadDetail(ctx.h, reply.streaming.threadId));
    ctx.check(`${name}: the reply is still streaming`, status === "running", status);
    if (status !== "running") ctx.failures.push(`${name} | the reply had stopped streaming`);
  }
  const edge = atEnd ? (reply.streaming === null ? "bottom" : null) : "top";
  const paced = !ctx.reduced;
  const watch = edge === null && !paced ? null : readerParagraphStill(edge, paced);
  await watchedToggle(ctx, title, watch, toggle);
  if (!atEnd) return;

  const stays = (await ctx.page.eval(restsAtEnd)) === true;
  ctx.check(`${name}: the transcript still rests at its end`, stays);
  if (!stays) ctx.failures.push(`${name} | left the transcript's end`);
};

/** Opens and closes the rail at 1280, first resting at the transcript's end, then partway up. */
const railOverReply = async (ctx: Matrix, reply: Reply) => {
  const { kind } = reply;
  const { page } = ctx;
  for (const where of ["at the end", "partway up"] as const) {
    const atEnd = where === "at the end";
    if (!atEnd) {
      for (let step = 0; step < 4; step += 1) {
        await page.scrollBy(TRANSCRIPT_SCROLLER, -120);
        await Bun.sleep(60);
      }
      await Bun.sleep(900);
    }
    const over = `at 1280 over a ${kind} long reply, ${where}`;
    await toggleOver(ctx, `The rail opens ${over}`, atEnd, reply, async () => {
      await page.click(SHOW_RAIL);
      await page.waitForSelector(RAIL, 5_000);
      await Bun.sleep(1_200);
    });
    const shot = `rail-${kind}-reply-${atEnd ? "end" : "up"}${ctx.reduced ? "-reduced" : ""}`;
    await ctx.shot(shot);
    await toggleOver(ctx, `The rail closes ${over}`, atEnd, reply, async () => {
      await page.click(HIDE_RAIL);
      await page.waitForGone(RAIL, 5_000);
      await Bun.sleep(1_200);
    });
  }
};

/**
 * The rail rewraps a long reply: one that had settled before the page opened, laid out as is,
 * one that arrived while it was open, whose height eases to each new layout, and one that is
 * still streaming in as the rail opens and closes.
 */
export const railOverLongReplies = async (ctx: Matrix) => {
  const { h, fx, page } = ctx;
  const replyPath = NodePath.join(h.tempRoot, "long-reply.md");
  NodeFS.writeFileSync(replyPath, LONG_REPLY);
  const prompt = `Write it up [paste:${replyPath}]`;

  const settled = await createAgent(h, fx, "Settled Reply Lead");
  await h.apiOk("POST", `/api/threads/${settled.primaryThreadId}/turns`, { prompt });
  await waitForIdle(h, settled.primaryThreadId);
  await openBot(ctx, settled.agentId);
  await page.resize(1280, 800);
  await Bun.sleep(900);
  await railOverReply(ctx, { kind: "settled", streaming: null });

  const streamed = await createAgent(h, fx, "Streamed Reply Lead");
  await openBot(ctx, streamed.agentId);
  await page.resize(1280, 800);
  await Bun.sleep(600);
  await h.apiOk("POST", `/api/threads/${streamed.primaryThreadId}/turns`, { prompt });
  await waitForIdle(h, streamed.primaryThreadId);
  await Bun.sleep(1_500);
  await railOverReply(ctx, { kind: "streamed", streaming: null });

  const live = await createAgent(h, fx, "Streaming Reply Lead");
  await openBot(ctx, live.agentId);
  await page.resize(1280, 800);
  await Bun.sleep(600);
  await h.apiOk("POST", `/api/threads/${live.primaryThreadId}/turns`, {
    prompt: `${prompt} [slow:${STREAMING_FOR_S}]`,
  });
  await waitForRunning(h, live.primaryThreadId);
  await Bun.sleep(1_200);
  await railOverReply(ctx, { kind: "streaming", streaming: { threadId: live.primaryThreadId } });
  await waitForIdle(h, live.primaryThreadId);
};
