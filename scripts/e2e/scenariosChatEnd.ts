import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { checkEased, checkEnd, checkHolds, checkRestsAtEnd, recordEnd } from "./chatEndProbe.ts";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import {
  COMPOSER,
  clickSidebarThread,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
  typeInComposer,
} from "./scenarioKit.ts";
import { scrollState, tallPrompt } from "./scenariosAutoScroll.ts";
import { type CrewSeed, delegateFromCaptain, LIVE_CREW_ROW } from "./scenariosCrew.ts";

const SCROLLER = ".scroll-fade-y:has(article[data-turn-id])";
const STREAMED_LINES = 22;
const RESTING_PX = 1;
/** A 36px crew row gives way to a follow-on turn that is 18px tall until its first words. */
const WAKE_ROOM_PX = 18;

/** Tall history, so the view has somewhere to scroll before the turn under test. */
const seededThread = async ({ h, fx }: ScenarioContext) => {
  const threadId = await createThread(h, fx, tallPrompt("seed", 40));
  await waitForIdle(h, threadId);
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: tallPrompt("more", 40) });
  await waitForIdle(h, threadId);
  return threadId;
};

type Motion = "smooth" | "reduced";

interface RecordedSend {
  readonly label: string;
  readonly prompt: string;
  readonly settleMs: number;
  readonly motion: Motion;
}

const sendRecorded = async (
  ctx: ScenarioContext,
  { label, prompt, settleMs, motion }: RecordedSend,
) => {
  await typeInComposer(ctx.page, prompt);
  await Bun.sleep(200);
  const frames = await recordEnd(ctx.page, () => ctx.page.press("Enter"), settleMs);
  checkEnd(ctx, label, frames);
  if (motion === "smooth") checkEased(ctx, label, frames);
  await ctx.shot(label.replaceAll(" ", "-"));
};

const readerLeavesAndReturns = async (ctx: ScenarioContext, threadId: string) => {
  const { h, page, check } = ctx;
  await typeInComposer(page, `${tallPrompt("reading", 12)}\n[slow:5]`);
  await page.press("Enter");
  await Bun.sleep(900);
  await page.scrollBy(SCROLLER, -500);
  await Bun.sleep(300);
  const reading = await scrollState(ctx);
  await Bun.sleep(1_200);
  const later = await scrollState(ctx);
  check(
    "Scrolling up mid-reply stops the chat from following",
    Number(reading.distance) > 300 &&
      Math.abs(Number(later.top) - Number(reading.top)) <= RESTING_PX,
    { reading, later },
  );

  await page.scrollBy(SCROLLER, 2_000);
  await waitForIdle(h, threadId);
  await Bun.sleep(400);
  const back = await scrollState(ctx);
  check("Scrolling back to the end follows again", Number(back.distance) <= RESTING_PX, back);
};

interface View {
  readonly id: number;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly motion: Motion;
}

const VIEWS: ReadonlyArray<View> = [
  { id: 98, label: "desktop", width: 1440, height: 900, motion: "smooth" },
  { id: 99, label: "narrow", width: 480, height: 800, motion: "smooth" },
  { id: 100, label: "reduced motion", width: 1440, height: 900, motion: "reduced" },
];

const threadEnd = ({ id, label, width, height, motion }: View): Scenario => ({
  id,
  name: `A thread never scrolls past the end of its content (${label})`,
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    await page.emulateReducedMotion(motion === "reduced");
    await page.resize(1440, 900);
    const threadId = await seededThread(ctx);
    const elsewhere = await createThread(h, fx, "Elsewhere");
    await openThread(ctx, elsewhere);
    checkEnd(ctx, "open", await recordEnd(page, () => clickSidebarThread(page, threadId), 700));

    await page.resize(width, height);
    await Bun.sleep(500);
    await sendRecorded(ctx, {
      label: "send",
      prompt: "Short follow up [slow:1]",
      settleMs: 2_000,
      motion,
    });
    await waitForIdle(h, threadId);

    const reply = NodePath.join(h.tempRoot, `chat-end-${id}.md`);
    const lines = Array.from({ length: STREAMED_LINES }, (_, index) => `Line ${index}\n\n`);
    NodeFS.writeFileSync(reply, lines.join(""));
    await sendRecorded(ctx, {
      label: "stream",
      prompt: `Stream it [stream:${reply}]`,
      settleMs: 7_500,
      motion,
    });
    await waitForIdle(h, threadId);
    await readerLeavesAndReturns(ctx, threadId);
  },
});

const botEnd: Scenario = {
  id: 101,
  name: "A bot chat never scrolls past the end of its content as a worker's row arrives",
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    const lead = await createAgent(h, fx, "Chat End Lead");
    const threadId = lead.primaryThreadId;
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: tallPrompt("lead", 40) });
    await waitForIdle(h, threadId);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(COMPOSER, 15_000);
    await Bun.sleep(800);

    await sendRecorded(ctx, {
      label: "bot send",
      prompt: "Short bot follow up [slow:1]",
      settleMs: 2_500,
      motion: "smooth",
    });
    await waitForIdle(h, threadId);
    const worker = await recordEnd(
      page,
      () => delegateFromCaptain(ctx, lead, "End worker", "Brief [slow:3]"),
      6_000,
    );
    checkEnd(ctx, "worker row", worker, WAKE_ROOM_PX);
    checkEased(ctx, "worker row", worker);
    await ctx.shot("worker-row");
  },
};

const ROSTER_TOGGLE = `${LIVE_CREW_ROW} [data-crew-header] button[aria-expanded]`;

type CrewLead = Parameters<typeof delegateFromCaptain>[1];

const startWorkers = async (ctx: ScenarioContext, lead: CrewLead) => {
  const workers = [
    await delegateFromCaptain(ctx, lead, "Leaving parser", "Brief [slow:120]"),
    await delegateFromCaptain(ctx, lead, "Leaving docs", "Brief [slow:120]"),
  ];
  await ctx.page.waitForSelector(LIVE_CREW_ROW, 10_000);
  await Bun.sleep(1_500);
  return workers;
};

/** Canceling wakes no Lead, so the row's own exit is all that moves the end. */
const recordCancel = (ctx: ScenarioContext, workers: ReadonlyArray<CrewSeed>) =>
  recordEnd(
    ctx.page,
    () =>
      Promise.all(
        workers.map((worker) =>
          ctx.h.apiOk("POST", `/api/delegations/${worker.delegationId}/cancel`),
        ),
      ),
    2_500,
  );

const recordLeave = async (
  ctx: ScenarioContext,
  label: string,
  workers: ReadonlyArray<CrewSeed>,
) => {
  const frames = await recordCancel(ctx, workers);
  ctx.check(
    `${label}: the crew row is gone with its workers`,
    await succeeds(ctx.page.waitForGone("[data-crew-row]", 5_000)),
  );
  await ctx.shot(label.replaceAll(" ", "-"));
  return frames;
};

const crewLeaves: Scenario = {
  id: 105,
  name: "The crew row leaves the chat without a jump or blank space once its workers settle",
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    const lead = await createAgent(h, fx, "Crew Leaves Lead");
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
      prompt: tallPrompt("lead", 40),
    });
    await waitForIdle(h, lead.primaryThreadId);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(COMPOSER, 15_000);

    const closed = await recordLeave(ctx, "closed row leaves", await startWorkers(ctx, lead));
    checkRestsAtEnd(ctx, "closed row leaves", closed);
    checkEased(ctx, "closed row leaves", closed);

    const openWorkers = await startWorkers(ctx, lead);
    await page.click(ROSTER_TOGGLE);
    await Bun.sleep(1_000);
    await ctx.shot("open-roster");
    const one = await recordCancel(ctx, openWorkers.slice(0, 1));
    checkRestsAtEnd(ctx, "one worker leaves the open roster", one);
    checkEased(ctx, "one worker leaves the open roster", one);
    await ctx.shot("one-worker-left");
    const open = await recordLeave(ctx, "open roster leaves", openWorkers.slice(1));
    checkRestsAtEnd(ctx, "open roster leaves", open);
    checkEased(ctx, "open roster leaves", open);

    const slightWorkers = await startWorkers(ctx, lead);
    await page.scrollBy(SCROLLER, -20);
    await Bun.sleep(300);
    const slight = await recordLeave(ctx, "row leaves just above the end", slightWorkers);
    checkRestsAtEnd(ctx, "row leaves just above the end", slight);
    checkEased(ctx, "row leaves just above the end", slight);

    const readingWorkers = await startWorkers(ctx, lead);
    await page.scrollBy(SCROLLER, -500);
    await Bun.sleep(300);
    const reading = await recordLeave(ctx, "row leaves while reading back", readingWorkers);
    checkHolds(ctx, "row leaves while reading back", reading);
  },
};

export const CHAT_END_SCENARIOS: ReadonlyArray<Scenario> = [
  ...VIEWS.map(threadEnd),
  botEnd,
  crewLeaves,
];
