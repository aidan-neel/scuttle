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
