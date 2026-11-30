import { waitForIdle, waitForRunning, waitForThread, turnsOf } from "./fixtures.ts";
import { asRecord, records } from "./json.ts";
import {
  COMPOSER,
  js,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import {
  CREW_LIST,
  type CrewSeed,
  delegateFromCaptain,
  startCaptain,
  WAITING_LINE,
} from "./scenariosCrew.ts";

const readConversation = async (ctx: ScenarioContext) =>
  asRecord(
    await ctx.page.eval(`(() => {
      const articles = [...document.querySelectorAll("article[data-turn-id]")];
      const column = articles[0].closest('[class*="max-w-composer"]');
      const lines = [...document.querySelectorAll(${js(WAITING_LINE)})];
      const line = lines[0];
      const count = (el) => (el?.innerText ?? "").split("Waiting on").length - 1;
      return {
        lineCount: lines.length,
        keys: line ? [...line.querySelectorAll("a")].map((a) => a.textContent.trim()) : [],
        afterNewest: Boolean(line) && line.getBoundingClientRect().top >= articles.at(-1).getBoundingClientRect().bottom,
        waitingOnCount: count(column) - count(column.querySelector('[role="status"].sr-only')),
        history: [...column.querySelectorAll(${js(`${CREW_LIST} [role="listitem"]`)})].map((el) => el.textContent.trim()),
      };
    })()`),
    "conversation",
  );

const lineLists = (ctx: ScenarioContext, seeds: ReadonlyArray<CrewSeed>) =>
  ctx.page
    .waitFor(
      `[...document.querySelectorAll(${js(`${WAITING_LINE} a`)})].map((a) => a.textContent.trim()).join() === ${js(seeds.map((seed) => seed.key).join())}`,
      10_000,
    )
    .then(() => true)
    .catch(() => false);

const checkOneLine = async (ctx: ScenarioContext, when: string, seeds: ReadonlyArray<CrewSeed>) => {
  const shown = await lineLists(ctx, seeds);
  const view = await readConversation(ctx);
  ctx.check(
    `[${when}] The line lists ${seeds.length} running workers, oldest first`,
    shown,
    view.keys,
  );
  ctx.check(
    `[${when}] There is one waiting line, after the newest message`,
    view.lineCount === 1 && view.afterNewest === true,
    view,
  );
  ctx.check(`[${when}] No earlier message says "Waiting on"`, view.waitingOnCount === 1, view);
  const history = Array.isArray(view.history) ? view.history.map(String) : [];
  ctx.check(
    `[${when}] History lines never say waiting or running`,
    history.every((text) => !/waiting|running/i.test(text)),
    history,
  );
};

/** Samples the conversation after every DOM change, so a one-frame flicker cannot slip through. */
const watchConversation = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const column = document.querySelector("article[data-turn-id]").closest('[class*="max-w-composer"]');
    const said = () => column.querySelector(':scope > p[role="status"]')?.textContent ?? "missing";
    const seen = { samples: 0, missing: 0, doubled: 0, working: 0, overlap: 0, announced: [said()] };
    const read = () => {
      const lines = column.querySelectorAll(${js(WAITING_LINE)}).length;
      const working = [...column.querySelectorAll("article[data-turn-id] button")]
        .some((button) => button.textContent.startsWith("Working"));
      seen.samples += 1;
      if (lines === 0) seen.missing += 1;
      if (lines > 1) seen.doubled += 1;
      if (working) seen.working += 1;
      if (working && lines > 0) seen.overlap += 1;
      if (said() !== seen.announced.at(-1)) seen.announced.push(said());
    };
    new MutationObserver(read).observe(column, { subtree: true, childList: true, characterData: true, attributes: true });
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
  const asking = await page
    .waitFor(
      `document.querySelector(${js(WAITING_LINE)})?.textContent.includes(${js(`${asker.key} is waiting for an answer`)})`,
      4_000,
    )
    .then(() => true)
    .catch(() => false);
  check("The line says who is waiting for an answer while the agent answers", asking);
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
    `!document.querySelector(${js(WAITING_LINE)})?.textContent.includes("for an answer")`,
    10_000,
  );
  await Bun.sleep(500);
  const seen = await watched(ctx);
  check(
    "The line never flickers or doubles when the hidden turn starts and ends",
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
  name: "One waiting line lists the workers of every turn",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const captain = await startCaptain(ctx, "Captain Waiting", "Start the parser and the UI work");
    const start = (title: string, seconds: number) =>
      delegateFromCaptain(ctx, captain, title, `${title} brief [slow:${seconds}]`);
    const first = [await start("Parser", 20), await start("Interface", 120)];
    await page.goto(ctx.url(`/agents/${captain.agentId}`));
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
    const hidden = await page
      .waitFor(`!document.querySelector(${js(WAITING_LINE)})`, 4_000)
      .then(() => true)
      .catch(() => false);
    check("The line hides during the agent's own turn", hidden);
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
      `The line and a "Working" label never show together`,
      Number(seen.working) > 0 && seen.overlap === 0,
      seen,
    );
    await ctx.shot("returned");

    await page.goto(ctx.url(`/agents/${captain.agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    await checkOneLine(ctx, "reload", rest);
    await ctx.shot("reloaded");

    for (const seed of rest) {
      await h.apiOk("POST", `/api/delegations/${seed.delegationId}/cancel`);
    }
    const gone = await page
      .waitFor(`!document.querySelector(${js(WAITING_LINE)})`, 10_000)
      .then(() => true)
      .catch(() => false);
    check("The line goes away once no worker runs", gone);
    await waitForIdle(h, captain.primaryThreadId);
  },
};

export const WAITING_SCENARIOS: ReadonlyArray<Scenario> = [oneLineAcrossTurns];
