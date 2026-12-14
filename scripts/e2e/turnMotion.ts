import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { MIN_TRAVEL_MS, STEP_LIMIT_PX, stepsPerFrame } from "./questionMotionProbe.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { COMPOSER, js, type ScenarioContext, typeInComposer } from "./scenarioKit.ts";

const LONG_TOKEN = `sha256:${"0123456789abcdef".repeat(6)}`;
const STREAMED =
  "The bench reran every flaky suite on its own worktree and kept a log of each retry so the next run can skip what already passed. ";

export interface TurnFrame {
  readonly t: number;
  readonly id: string;
  readonly turn: number;
  readonly turnClip: boolean;
  readonly replyClip: boolean;
  readonly live: boolean;
  readonly card: number;
  readonly leaving: boolean;
  readonly inert: boolean;
}

/**
 * Samples each painted frame of the last turn: its height, whether its landing wrapper and its
 * reply box clip, whether it still streams, and the permission card in it with its exit state.
 */
const START = `(() => {
  const frames = [];
  let running = true;
  const sample = () => {
    const turns = document.querySelectorAll("article[data-turn-id]");
    const last = turns[turns.length - 1];
    const wrapper = last?.parentElement?.parentElement;
    const shown = wrapper ?? last;
    const reply = last?.querySelector(".response-prose")?.closest("[data-assistant-messages] > div");
    const card = last?.querySelector("[data-permission-card]");
    const cardFrame = card?.closest("[data-card-surface]")?.parentElement;
    frames.push({
      t: performance.now(),
      id: last?.dataset.turnId ?? "",
      turn: shown ? shown.getBoundingClientRect().height : 0,
      turnClip: wrapper ? wrapper.style.overflowY === "clip" : false,
      replyClip: reply ? reply.style.overflowY === "clip" : false,
      live: last ? last.hasAttribute("data-turn-live") : false,
      card: cardFrame ? cardFrame.getBoundingClientRect().height : -1,
      leaving: card ? card.closest("[data-leaving]") !== null : false,
      inert: card ? card.closest("[inert]") !== null : false,
    });
  };
  const tick = () => {
    if (!running) return;
    setTimeout(sample, 0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__turnFrames = () => {
    running = false;
    return frames;
  };
})()`;

const startTurnFrames = (ctx: ScenarioContext) => ctx.page.eval(START);

const stopTurnFrames = async (ctx: ScenarioContext): Promise<ReadonlyArray<TurnFrame>> => {
  const raw = await ctx.page.eval("window.__turnFrames()");
  if (!Array.isArray(raw)) return [];
  return raw.map((value) => {
    const frame = asRecord(value, "turn frame");
    return {
      t: Number(frame.t),
      id: String(frame.id),
      turn: Number(frame.turn),
      turnClip: frame.turnClip === true,
      replyClip: frame.replyClip === true,
      live: frame.live === true,
      card: Number(frame.card),
      leaving: frame.leaving === true,
      inert: frame.inert === true,
    };
  });
};

const spanMs = (frames: ReadonlyArray<TurnFrame>) =>
  frames.length === 0 ? 0 : (frames.at(-1)?.t ?? 0) - (frames[0]?.t ?? 0);

/** The biggest step per 16.7ms frame, compared only between frames of the same last turn. */
const maxStep = (frames: ReadonlyArray<TurnFrame>, read: (frame: TurnFrame) => number) => {
  const pairs = frames.slice(1).flatMap((frame, index) => {
    const before = frames[index];
    if (before === undefined || before.id !== frame.id) return [];
    return stepsPerFrame([
      { t: before.t, value: read(before) },
      { t: frame.t, value: read(frame) },
    ]);
  });
  return Math.round(Math.max(0, ...pairs));
};

/**
 * A prompt sent from the composer lands while its reply already streams in. One height engine
 * moves it: the landing wrapper and the reply box never animate at once, and a streaming reply
 * clips only while it grows, so focus rings at its edges show between lines.
 */
export const checkLandingTurn = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const lead = await createAgent(h, fx, "Landing Lead");
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
  await waitForIdle(h, lead.primaryThreadId);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(800);
  const replyPath = NodePath.join(h.tempRoot, "landing-stream.md");
  NodeFS.writeFileSync(replyPath, `${STREAMED.repeat(3)}Artifact ${LONG_TOKEN} is ready.`);
  await typeInComposer(page, `Write it up [stream:${replyPath}]`);
  await startTurnFrames(ctx);
  await page.press("Enter");
  await waitForRunning(h, lead.primaryThreadId);
  await waitForIdle(h, lead.primaryThreadId, 60_000);
  await Bun.sleep(600);
  const frames = await stopTurnFrames(ctx);
  const streaming = frames.filter((frame) => frame.live && frame.t - (frames[0]?.t ?? 0) > 600);
  const landing = {
    frames: frames.length,
    both: frames.filter((frame) => frame.turnClip && frame.replyClip).length,
    streaming: streaming.length,
    replyClipped: streaming.filter((frame) => frame.replyClip).length,
    turnClipped: streaming.filter((frame) => frame.turnClip).length,
    maxStep: maxStep(frames, (frame) => frame.turn),
  };
  ctx.note(`LANDING ${JSON.stringify(landing)}`);
  check(
    "A landing turn and its reply never run two height springs at once",
    landing.frames > 30 && landing.both === 0,
    landing,
  );
  check(
    "A streaming reply clips only while it grows, and the landed turn not at all",
    landing.streaming > 60 &&
      landing.replyClipped < landing.streaming / 2 &&
      landing.turnClipped === 0,
    landing,
  );
  check(
    `The landing turn grows at most ${STEP_LIMIT_PX}px per frame`,
    landing.maxStep <= STEP_LIMIT_PX,
    landing,
  );
  await ctx.shot("landing-turn");
  await page.resize(390, 844);
  await Bun.sleep(500);
  const sideways = await page.eval(
    `(() => { const el = document.querySelector(${js(TRANSCRIPT_SCROLLER)}); return el === null ? null : el.scrollWidth - el.clientWidth; })()`,
  );
  check(
    "At 390 a long unbroken token in a reply wraps instead of scrolling the transcript sideways",
    sideways === 0,
    sideways,
  );
  await ctx.shot("long-token-390");
  await page.resize(1440, 900);
};

/**
 * The Lead's own permission card opens inside its turn and, once answered, closes over several
 * frames with its controls inert, so nothing below it snaps up.
 */
export const checkLeadPermission = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const lead = await createAgent(h, fx, "Permission Lead");
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
  await waitForIdle(h, lead.primaryThreadId);
  await h.apiOk("PATCH", `/api/threads/${lead.primaryThreadId}`, {
    runtimeMode: "approval-required",
  });
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(800);
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
    prompt: "Check the push [slow:2] [permission]",
  });
  await waitForRunning(h, lead.primaryThreadId);
  await Bun.sleep(1_200);
  await startTurnFrames(ctx);
  const card = "article[data-turn-id] [data-permission-card]";
  await page.waitForSelector(card, 15_000);
  await Bun.sleep(600);
  const arrival = await stopTurnFrames(ctx);
  await ctx.shot("lead-permission");
  const allow = await page.pick(`${card} button`, { text: "Allow once", exact: true });
  await startTurnFrames(ctx);
  if (allow !== null) await page.click(allow);
  await page.waitForGone(card, 10_000);
  await Bun.sleep(400);
  const exit = await stopTurnFrames(ctx);
  await waitForIdle(h, lead.primaryThreadId);
  const shown = arrival.findIndex((frame) => frame.card >= 0);
  const from = arrival[shown - 1]?.turn ?? 0;
  const to = arrival.at(-1)?.turn ?? 0;
  const cardHeight = arrival.at(-1)?.card ?? 0;
  const revealing = arrival.filter((frame) => frame.card > 0.5 && frame.card < cardHeight - 0.5);
  const opening = arrival.filter(
    (frame) => frame.turn > Math.min(from, to) + 0.5 && frame.turn < Math.max(from, to) - 0.5,
  );
  const leaving = exit.filter((frame) => frame.leaving);
  const motion = {
    openMs: Math.round(spanMs(opening)),
    revealMs: Math.round(spanMs(revealing)),
    arrivalStep: maxStep(arrival, (frame) => frame.turn),
    leavingMs: Math.round(spanMs(leaving)),
    leavingLive: leaving.filter((frame) => !frame.inert).length,
    exitStep: maxStep(exit, (frame) => frame.turn),
  };
  ctx.note(`PERMISSION ${JSON.stringify(motion)}`);
  check(
    `The Lead's permission card opens over at least ${MIN_TRAVEL_MS}ms, at most ${STEP_LIMIT_PX}px per frame`,
    motion.openMs >= MIN_TRAVEL_MS &&
      motion.revealMs >= MIN_TRAVEL_MS &&
      motion.arrivalStep <= STEP_LIMIT_PX,
    motion,
  );
  check(
    "Answered, the card closes over several frames with its buttons inert, and the turn never snaps",
    motion.leavingMs >= MIN_TRAVEL_MS &&
      motion.leavingLive === 0 &&
      motion.exitStep <= STEP_LIMIT_PX,
    motion,
  );
};
