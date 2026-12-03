import { createThread, turnsOf, waitForIdle, waitForRunning, waitForThread } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  bodyIncludes,
  COMPOSER,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import {
  CREW_LIST,
  WAITING_LINE,
  type CrewSeed,
  delegateFromCaptain,
  settleCrew,
  startCaptain,
} from "./scenariosCrew.ts";

const AT_BOTTOM_PX = 32;
const MAX_LINE_GAP_PX = 64;
const MIN_ANCHOR_PX = 400;

export const SCROLLER = `document.querySelector("article[data-turn-id]").closest(".overflow-y-auto")`;

export const tallPrompt = (label: string, lines = 60) =>
  Array.from({ length: lines }, (_, i) => `${label} line ${i + 1}`).join("\n");

export const scrollState = async (ctx: ScenarioContext) =>
  asRecord(
    await ctx.page.eval(`(() => {
      const el = ${SCROLLER};
      return {
        top: el.scrollTop,
        distance: el.scrollHeight - el.scrollTop - el.clientHeight,
        overflow: el.scrollHeight - el.clientHeight,
        scrollHeight: el.scrollHeight,
      };
    })()`),
    "scrollState",
  );

const reachesBottom = async (ctx: ScenarioContext, label: string, extra = "true") => {
  const reached = await ctx.page
    .waitFor(
      `(() => { const el = ${SCROLLER}; return el.scrollHeight - el.scrollTop - el.clientHeight <= ${AT_BOTTOM_PX} && (${extra}); })()`,
      2_000,
    )
    .then(() => true)
    .catch(() => false);
  ctx.check(label, reached, await scrollState(ctx));
};

const inView = (elementExpr: string) =>
  `(() => {
    const target = ${elementExpr};
    if (!target) return false;
    const box = target.getBoundingClientRect();
    const view = ${SCROLLER}.getBoundingClientRect();
    return box.height > 0 && box.bottom <= view.bottom + 1 && box.bottom > view.top;
  })()`;

const bubble = (prefix: string) =>
  `[...document.querySelectorAll("article[data-turn-id] .bg-bubble")].find((el) => el.textContent.startsWith(${js(prefix)}))`;

const crewLine = (seed: CrewSeed) =>
  `document.querySelector(${js(`:is(${CREW_LIST}, ${WAITING_LINE}) a[href="/threads/${seed.childThreadId}"]`)})?.closest(${js(`[role="listitem"], ${WAITING_LINE}`)})`;

const send = async (ctx: ScenarioContext, text: string) => {
  await typeInComposer(ctx.page, text);
  await ctx.page.press("Enter");
};

const scrollUp = async (ctx: ScenarioContext) => {
  await ctx.page.scrollBy(".scroll-fade-y:has(article[data-turn-id])", -900);
  await Bun.sleep(500);
};

const openCaptain = async (ctx: ScenarioContext, agentId: string) => {
  await ctx.page.goto(ctx.url(`/agents/${agentId}`));
  await ctx.page.waitForSelector(COMPOSER, 30_000);
  await ctx.page.waitForSelector("article[data-turn-id]", 20_000);
  await Bun.sleep(400);
};

const steerAutoScroll: Scenario = {
  id: 32,
  name: "Mid-run steers and crew lines auto-scroll into view",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const threadId = await createThread(h, fx, tallPrompt("base"));
    await waitForIdle(h, threadId);
    await openThread(ctx, threadId);
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, {
      prompt: `${tallPrompt("busy")}\n[slow:20]`,
    });
    await waitForRunning(h, threadId);
    await bodyIncludes(page, "busy line 60");
    await reachesBottom(ctx, "A prompt from elsewhere scrolls an open thread to the bottom");

    await scrollUp(ctx);
    const away = await scrollState(ctx);
    check("Scrolling up mid-run stops following", Number(away.distance) > 300, away);
    await send(ctx, "steer one [slow:20]");
    await reachesBottom(
      ctx,
      "A steer sent while scrolled up scrolls its bubble into view",
      inView(bubble("steer one")),
    );
    await ctx.shot("steer-one");

    await waitForThread(h, threadId, (detail) =>
      turnsOf(detail).some(
        (turn) => String(turn.userMessage).startsWith("steer one") && turn.status === "running",
      ),
    );
    await send(ctx, "steer two [slow:6]");
    await reachesBottom(
      ctx,
      "A second steer while already at the bottom scrolls into view",
      inView(bubble("steer two")),
    );
    await Bun.sleep(700);
    await page.eval(`(() => {
      const el = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
      const filler = document.createElement("div");
      filler.id = "e2e-growth";
      filler.style.height = "1500px";
      el.append(filler);
    })()`);
    await reachesBottom(
      ctx,
      "Growth after the steer is still followed (observer is not frozen)",
      `${SCROLLER}.scrollHeight > ${SCROLLER}.clientHeight + 1400`,
    );
    await scrollUp(ctx);
    const reading = await scrollState(ctx);
    await page.eval(`(() => { document.querySelector("#e2e-growth").style.height = "2200px"; })()`);
    await Bun.sleep(400);
    const after = await scrollState(ctx);
    check("Growth does not move a reader who scrolled up", reading.top === after.top, {
      reading,
      after,
    });
    await page.eval(`document.querySelector("#e2e-growth").remove()`);
    await waitForIdle(h, threadId, 30_000);

    const captain = await startCaptain(ctx, "Captain Scroll", tallPrompt("captain base"));
    await openCaptain(ctx, captain.agentId);
    await h.apiOk("POST", `/api/threads/${captain.primaryThreadId}/turns`, {
      prompt: `${tallPrompt("captain work")}\n[slow:20]`,
    });
    await waitForRunning(h, captain.primaryThreadId);
    await bodyIncludes(page, "captain work line 60");
    await send(ctx, "captain steer [slow:1]");
    await reachesBottom(
      ctx,
      "Steering the captain scrolls its bubble into view",
      inView(bubble("captain steer")),
    );
    await waitForIdle(h, captain.primaryThreadId);

    await h.apiOk("POST", `/api/threads/${captain.primaryThreadId}/turns`, {
      prompt: tallPrompt("captain delegate"),
    });
    await waitForIdle(h, captain.primaryThreadId);
    await reachesBottom(ctx, "Captain page rests at the bottom of an overflowing turn");
    const before = await scrollState(ctx);
    const seed = await delegateFromCaptain(ctx, captain, "Scroll worker", "Scroll brief [slow:4]");
    await reachesBottom(
      ctx,
      `"Waiting on ${seed.key}" auto-scrolls into view`,
      `${inView(crewLine(seed))} && ${crewLine(seed)}.textContent.includes("Waiting on")`,
    );
    const running = await scrollState(ctx);
    check(
      "The crew line grew the conversation and the view followed it",
      Number(running.scrollHeight) > Number(before.scrollHeight) &&
        Number(running.top) > Number(before.top),
      { before, running },
    );
    await ctx.shot("crew-line-running");
    await settleCrew(ctx, seed);
    await Bun.sleep(300);
    await reachesBottom(ctx, "The view follows the captain's wake-up reply");
  },
};

const probePlacement = async (ctx: ScenarioContext, seed: CrewSeed) =>
  asRecord(
    await ctx.page.eval(`(() => {
      const line = ${crewLine(seed)};
      const list = line.closest(${js(`${CREW_LIST}, ${WAITING_LINE}`)});
      const article = list.closest("article[data-turn-id]");
      const content = list.previousElementSibling;
      const anchor = list.closest('[style*="min-height"]');
      const icon = line.querySelector("a svg");
      const iconBox = icon?.getBoundingClientRect();
      return {
        insideArticle: Boolean(article),
        minHeight: anchor ? parseFloat(anchor.style.minHeight) : 0,
        gap: list.getBoundingClientRect().top - content.getBoundingClientRect().bottom,
        contentText: content.textContent.slice(0, 80),
        blankBelow: anchor ? anchor.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom : 0,
        listBottom: list.getBoundingClientRect().bottom,
        iconSize: iconBox ? [iconBox.width, iconBox.height] : null,
        iconPaths: icon ? [...icon.children].map((el) => el.getAttribute("d") ?? el.tagName) : [],
        iconFill: icon?.getAttribute("fill") ?? null,
        iconStroke: icon?.getAttribute("stroke") ?? null,
      };
    })()`),
    "placement",
  );

const crewLinePlacement: Scenario = {
  id: 33,
  name: "Crew lines sit right under an anchored turn's message",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const captain = await startCaptain(ctx, "Captain Placement", "Plan the crew");
    await openCaptain(ctx, captain.agentId);
    await send(ctx, "Delegate the placement work");
    await waitForThread(h, captain.primaryThreadId, (detail) => turnsOf(detail).length === 2);
    await waitForIdle(h, captain.primaryThreadId);
    const seed = await delegateFromCaptain(
      ctx,
      captain,
      "Placement worker",
      "Placement brief [slow:4]",
    );
    await page.waitFor(`Boolean(${crewLine(seed)})`, 10_000);
    await Bun.sleep(300);
    const running = await probePlacement(ctx, seed);
    check(
      "The delegating prompt is anchored with more than 400px reserved",
      Number(running.minHeight) > MIN_ANCHOR_PX,
      running,
    );
    check(
      "The waiting line follows the newest turn instead of sitting inside it",
      running.insideArticle === false,
      running,
    );
    check(
      "The crew line is less than 64px below the message",
      Number(running.gap) >= 0 && Number(running.gap) < MAX_LINE_GAP_PX,
      running,
    );
    check(
      "Reserved blank space stays below the crew line",
      Number(running.blankBelow) > 200,
      running,
    );
    check("The crew line is in view", (await page.eval(inView(crewLine(seed)))) === true);
    await ctx.shot("running");

    await settleCrew(ctx, seed);
    await Bun.sleep(500);
    const finished = await probePlacement(ctx, seed);
    check(
      "The finished line keeps its place under the message",
      Number(finished.gap) >= 0 && Number(finished.gap) < MAX_LINE_GAP_PX,
      finished,
    );
    const size = Array.isArray(finished.iconSize) ? finished.iconSize.map(Number) : [];
    check(
      "The crew link icon is a stroked outline circle between 12 and 14px",
      size.length === 2 &&
        size.every((side) => side >= 12 && side <= 14) &&
        finished.iconFill === "none" &&
        finished.iconStroke === "currentColor" &&
        Array.isArray(finished.iconPaths) &&
        finished.iconPaths.length === 1 &&
        String(finished.iconPaths[0]).replaceAll(" ", "").includes("a9"),
      finished,
    );
    const wake = asRecord(
      await page.eval(`(() => {
        const last = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
        return {
          top: last.getBoundingClientRect().top,
          hasBubble: Boolean(last.querySelector(".bg-bubble")),
          hasLine: Boolean(last.querySelector(${js(CREW_LIST)})),
          text: last.innerText.slice(0, 80),
        };
      })()`),
      "wake",
    );
    const wakeGap = Number(wake.top) - Number(finished.listBottom);
    check(
      "The captain's wake-up reply follows the crew line without a blank gap",
      wake.hasBubble === false && wake.hasLine === false && wakeGap >= 0 && wakeGap < 64,
      { wakeGap, wake },
    );
    await reachesBottom(ctx, "The view stays at the bottom after the wake-up reply");
    await ctx.shot("wake-up");
  },
};

export const AUTO_SCROLL_SCENARIOS: ReadonlyArray<Scenario> = [steerAutoScroll, crewLinePlacement];
