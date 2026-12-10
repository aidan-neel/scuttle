import { waitForIdle, waitForRunning, waitForThread, turnsOf } from "./fixtures.ts";
import { asRecord, records } from "./json.ts";
import {
  COMPOSER,
  js,
  type Scenario,
  type ScenarioContext,
  succeeds,
  typeInComposer,
} from "./scenarioKit.ts";
import {
  CREW_HEADER,
  type CrewSeed,
  delegateFromCaptain,
  LIVE_CREW_ROW,
  startCaptain,
} from "./scenariosCrew.ts";

/** Mirrors `LEAD_WORK_HOLD_MS` in apps/web/src/components/agents/crewRounds.ts. */
const LEAD_WORK_HOLD_MS = 1_200;
const HAND_OVER_SLACK_MS = 300;

const readConversation = async (ctx: ScenarioContext) =>
  asRecord(
    await ctx.page.eval(`(() => {
      const articles = [...document.querySelectorAll("article[data-turn-id]")];
      const column = articles[0].closest('[class*="max-w-composer"]');
      const lines = [...document.querySelectorAll(${js(LIVE_CREW_ROW)})];
      const line = lines[0];
      const count = (el) => (el?.innerText ?? "").split("Waiting on").length - 1;
      return {
        lineCount: lines.length,
        header: document.querySelector(${js(CREW_HEADER)})?.textContent ?? "",
        clock: Boolean(line?.querySelector("[data-crew-clock]")),
        docked: Boolean(line?.closest("[data-bot-tail]")) && !line?.closest("article"),
        waitingOnCount: count(column) - count(column.querySelector('[role="status"].sr-only')),
      };
    })()`),
    "conversation",
  );

/** Up to three workers are named in the header; four or more are counted. */
const headlineFor = (seeds: ReadonlyArray<CrewSeed>) => {
  if (seeds.length > 3) return `Waiting on ${seeds.length} workers`;
  const keys = seeds.map((seed) => seed.key);
  const last = keys.pop();
  return `Waiting on ${keys.length === 0 ? last : `${keys.join(", ")} & ${last}`}`;
};

const lineCounts = (ctx: ScenarioContext, seeds: ReadonlyArray<CrewSeed>) =>
  succeeds(
    ctx.page.waitFor(
      `document.querySelector(${js(CREW_HEADER)})?.textContent.startsWith(${js(headlineFor(seeds))})`,
      10_000,
    ),
  );

const checkOneLine = async (ctx: ScenarioContext, when: string, seeds: ReadonlyArray<CrewSeed>) => {
  const counted = await lineCounts(ctx, seeds);
  const view = await readConversation(ctx);
  ctx.check(`[${when}] The crew row reads "${headlineFor(seeds)}"`, counted, view.header);
  ctx.check(`[${when}] The crew row carries the one clock`, view.clock === true, view);
  ctx.check(
    `[${when}] There is one live crew row, at the end of the transcript below every message`,
    view.lineCount === 1 && view.docked === true,
    view,
  );
  ctx.check(`[${when}] No earlier message says "Waiting on"`, view.waitingOnCount === 1, view);
};

/** Samples the conversation after every DOM change, so a one-frame flicker cannot slip through. */
const watchConversation = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const column = document.querySelector("article[data-turn-id]").closest('[class*="max-w-composer"]');
    const said = () => column.querySelector(':scope > p[role="status"]')?.textContent ?? "missing";
    const seen = { samples: 0, missing: 0, doubled: 0, working: 0, overlap: 0, overlapMs: 0, announced: [said()] };
    let overlapFrom = null;
    const read = () => {
      const lines = document.querySelectorAll(${js(LIVE_CREW_ROW)}).length;
      const clocks = [...column.querySelectorAll("[data-work-live], [data-crew-clock]")]
        .filter((clock) => !clock.closest("[data-leaving]")).length;
      const crewClock = [...column.querySelectorAll(${js(`${LIVE_CREW_ROW} [data-crew-clock]`)})]
        .some((clock) => !clock.closest("[data-leaving]"));
      const working = [...column.querySelectorAll("article[data-turn-id] button")]
        .some((button) => button.textContent.startsWith("Working"));
      seen.samples += 1;
      if (lines === 0) seen.missing += 1;
      if (lines > 1 || clocks > 1) seen.doubled += 1;
      if (working) seen.working += 1;
      if (working && crewClock) {
        seen.overlap += 1;
        overlapFrom ??= performance.now();
        seen.overlapMs = Math.round(performance.now() - overlapFrom);
      }
      if (said() !== seen.announced.at(-1)) seen.announced.push(said());
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    window.__waitingWatch = seen;
    return true;
  })()`);

const watched = async (ctx: ScenarioContext) =>
  asRecord(await ctx.page.eval("window.__waitingWatch"), "waitingWatch");

const answerWorker = async (ctx: ScenarioContext, captainThreadId: string, asker: CrewSeed) => {
  const { h, page, check } = ctx;
  await watchConversation(ctx);
  const turnsBefore = await page.count("article[data-turn-id]");
  const answer = h.apiOk("POST", `/api/delegations/${asker.delegationId}/ask`, {
    question: "Which port? [slow:4]",
  });
  await waitForThread(h, captainThreadId, (detail) =>
    turnsOf(detail).some((turn) => turn.origin === "bounce" && turn.status === "running"),
  );
  const asking = await succeeds(page.waitForSelector(`${LIVE_CREW_ROW} [data-crew-clock]`, 4_000));
  check("The crew row keeps its clock while the Lead answers a worker", asking);
  await Bun.sleep(1_500);
  check(
    "The hidden turn adds no message to the conversation",
    (await page.count("article[data-turn-id]")) === turnsBefore,
  );
  await ctx.shot("answering-a-worker");
  await answer;
  await waitForThread(h, captainThreadId, (detail) =>
    turnsOf(detail).every((turn) => turn.status === "completed"),
  );
  await page.waitFor(
    `!document.querySelector(${js(CREW_HEADER)})?.textContent.includes("Answering")`,
    10_000,
  );
  await Bun.sleep(500);
  const seen = await watched(ctx);
  check(
    "The crew row never flickers, and the clock never doubles, as the hidden turn starts and ends",
    Number(seen.samples) > 0 && seen.missing === 0 && seen.doubled === 0,
    seen,
  );
  check(`No "Working" label shows during the hidden turn`, seen.working === 0, seen);
  check(
    "The announcement does not change or repeat",
    Array.isArray(seen.announced) &&
      seen.announced.length === 1 &&
      String(seen.announced[0]).startsWith("Waiting on"),
    seen.announced,
  );
};

const waitForCompleted = async (ctx: ScenarioContext, seed: CrewSeed) => {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const list = records(
      await ctx.h.apiOk("GET", `/api/threads/${seed.primaryThreadId}/delegations`),
      "delegations",
    );
    if (list.find((d) => d.id === seed.delegationId)?.status === "completed") return;
    await Bun.sleep(250);
  }
  throw new Error(`Delegation ${seed.key} did not complete`);
};

const oneLineAcrossTurns: Scenario = {
  id: 46,
  name: "One crew row lists the workers of every turn",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const captain = await startCaptain(ctx, "Captain Waiting", "Start the parser and the UI work");
    const start = (title: string, seconds: number) =>
      delegateFromCaptain(ctx, captain, title, `${title} brief [slow:${seconds}]`);
    const first = [await start("Parser", 20), await start("Interface", 120)];
    await page.goto(ctx.url(`/bots/${captain.agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await checkOneLine(ctx, "first turn", first);

    await h.apiOk("POST", `/api/threads/${captain.primaryThreadId}/turns`, {
      prompt: "Now start the docs and the tests",
    });
    await waitForIdle(h, captain.primaryThreadId);
    const all = [...first, await start("Docs", 120), await start("Tests", 120)];
    await checkOneLine(ctx, "second turn", all);
    await Bun.sleep(500);
    await ctx.shot("four-workers-two-turns");

    const [parser, ...rest] = all;
    if (parser === undefined) return;
    await waitForCompleted(ctx, parser);
    await checkOneLine(ctx, "one settled", rest);
    await waitForIdle(h, captain.primaryThreadId);

    const [asker] = rest;
    if (asker === undefined) return;
    await answerWorker(ctx, captain.primaryThreadId, asker);
    await checkOneLine(ctx, "after the answer", rest);

    await watchConversation(ctx);
    const turnsBefore = await page.count("article[data-turn-id]");
    await typeInComposer(page, "How is it going? [slow:5]");
    await page.press("Enter");
    await waitForRunning(h, captain.primaryThreadId);
    const handed = await succeeds(
      page.waitFor(
        `document.querySelector(${js(CREW_HEADER)})?.textContent.endsWith("working") && !document.querySelector(${js(CREW_HEADER)}).textContent.includes("Waiting on") && !document.querySelector(${js(`${LIVE_CREW_ROW} [data-crew-clock]`)})`,
        4_000,
      ),
    );
    check("During the agent's own turn the crew row gives up the clock", handed);
    const during = await readConversation(ctx);
    check(`Nothing says "Waiting on" during the turn`, during.waitingOnCount === 0, during);
    await ctx.shot("own-turn");
    await waitForThread(h, captain.primaryThreadId, (detail) =>
      turnsOf(detail).some((turn) => String(turn.userMessage).startsWith("How is it going")),
    );
    await waitForIdle(h, captain.primaryThreadId);
    await page.waitFor(
      `document.querySelectorAll("article[data-turn-id]").length > ${turnsBefore}`,
      10_000,
    );
    await checkOneLine(ctx, "after the new message", rest);
    const seen = await watched(ctx);
    check(
      `The crew row hands its clock to the Lead's "Working" label within the ${LEAD_WORK_HOLD_MS}ms hold`,
      Number(seen.working) > 0 && Number(seen.overlapMs) <= LEAD_WORK_HOLD_MS + HAND_OVER_SLACK_MS,
      seen,
    );
    await ctx.shot("returned");

    await page.goto(ctx.url(`/bots/${captain.agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await checkOneLine(ctx, "reload", rest);
    await ctx.shot("reloaded");

    for (const seed of rest) {
      await h.apiOk("POST", `/api/delegations/${seed.delegationId}/cancel`);
    }
    const gone = await succeeds(
      page.waitFor(`!document.querySelector(${js(LIVE_CREW_ROW)})`, 10_000),
    );
    check("The crew row stops being live once no worker runs", gone);
    await waitForIdle(h, captain.primaryThreadId);
  },
};

export const WAITING_SCENARIOS: ReadonlyArray<Scenario> = [oneLineAcrossTurns];
