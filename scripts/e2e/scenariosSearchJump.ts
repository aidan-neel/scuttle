import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  COMPOSER,
  js,
  LOCATION,
  LOCATION_POPUP,
  locationFilter,
  moveToNewWorktree,
  openLocation,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
  WORKTREE_LOCATION,
  worktreeForm,
} from "./scenarioKit.ts";

const SEEDED_TURNS = 40;
const FIRST_MARK = "JUMPMARK68A";
const SECOND_MARK = "JUMPMARK68B";
const BOT_MARK = "JUMPMARK68C";
const BOT_TURNS = 30;
const FIRST_MARK_TURN = 3;
const SECOND_MARK_TURN = 20;
const HOLD_SETTLE_MS = 1_600;
const SEARCH_INPUT = 'input[role="combobox"]';

// The desktop app runs in WebKit, which has no scroll anchoring to hide a turn that moves.
const WITHOUT_SCROLL_ANCHORING = `(() => {
  const style = document.createElement("style");
  style.textContent = "* { overflow-anchor: none !important; }";
  document.head.append(style);
})()`;

const turnPlacement = (mark: string) => `(() => {
  const article = [...document.querySelectorAll("article[data-turn-id]")].find((el) =>
    el.innerText.includes(${js(mark)}),
  );
  const scroller = article?.closest(".overflow-y-auto");
  if (!article || !scroller) return { mounted: false };
  const top = article.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  return {
    mounted: true,
    top,
    flashing: article.hasAttribute("data-turn-flash"),
    gap: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
    search: location.search,
  };
})()`;

const placement = async (ctx: ScenarioContext, mark: string) =>
  asRecord(await ctx.page.eval(turnPlacement(mark)), "turn placement");

const searchAndOpen = async (ctx: ScenarioContext, mark: string) => {
  const { page } = ctx;
  await page.press("k", ["Control"]);
  await page.waitFor(`document.activeElement?.matches(${js(SEARCH_INPUT)}) === true`, 5_000);
  await page.type(mark);
  await page.waitFor(`document.querySelector(${js(SEARCH_INPUT)})?.value === ${js(mark)}`, 5_000);
  await page.waitFor(
    `[...document.querySelectorAll('[role="option"]')].some((row) => row.innerText.includes(${js(mark)}))`,
    10_000,
  );
  await page.press("Enter");
  await page.waitForGone(SEARCH_INPUT, 5_000);
};

const checkJump = async (ctx: ScenarioContext, label: string, mark: string) => {
  const { page, check } = ctx;
  await page.waitFor(`(${turnPlacement(mark)}).mounted === true`, 10_000);
  const landed = await placement(ctx, mark);
  check(`${label}: the matched turn is mounted and flashes`, landed.flashing === true, landed);
  check(`${label}: the ?turnId param is cleared`, landed.search === "", landed);
  await ctx.shot(`${label.toLowerCase().replace(/\s+/g, "-")}-flash`);

  await Bun.sleep(HOLD_SETTLE_MS);
  const settled = await placement(ctx, mark);
  const top = Number(settled.top);
  check(
    `${label}: the matched turn is still at the top of the view after the hold ends`,
    top >= 0 && top <= 80,
    settled,
  );
  check(`${label}: the view did not snap back to the end`, Number(settled.gap) > 400, settled);
};

const searchJump: Scenario = {
  id: 68,
  name: "A message search hit opens its thread or bot at the matched turn, and again in the open thread",
  run: async (ctx) => {
    const { h, fx, page } = ctx;
    const other = await createThread(h, fx, "Search jump starting thread");
    await waitForIdle(h, other);
    const prompt = (index: number) => {
      if (index === FIRST_MARK_TURN) return `Earlier note ${FIRST_MARK} about the login flow`;
      if (index === SECOND_MARK_TURN) return `Middle note ${SECOND_MARK} about the cache`;
      return `Search jump filler turn ${index}`;
    };
    const target = await createThread(h, fx, prompt(0));
    await waitForIdle(h, target);
    for (let index = 1; index < SEEDED_TURNS; index += 1) {
      await h.apiOk("POST", `/api/threads/${target}/turns`, { prompt: prompt(index) });
      await waitForIdle(h, target);
    }

    await openThread(ctx, other);
    await page.eval(WITHOUT_SCROLL_ANCHORING);
    await searchAndOpen(ctx, FIRST_MARK);
    await page.waitFor(`location.pathname === ${js(`/threads/${target}`)}`, 10_000);
    await checkJump(ctx, "From another thread", FIRST_MARK);
    await ctx.shot("search-jump-first");

    await searchAndOpen(ctx, SECOND_MARK);
    await checkJump(ctx, "In the open thread", SECOND_MARK);
    await ctx.shot("search-jump-second");

    const bot = await createAgent(h, fx, "Jumpbot", { runtime: "local" });
    for (let index = 0; index < BOT_TURNS; index += 1) {
      const text = index === 2 ? `Bot note ${BOT_MARK} about deploys` : `Bot filler ${index}`;
      await h.apiOk("POST", `/api/agents/${bot.agentId}/turns`, { prompt: text });
      await waitForIdle(h, bot.primaryThreadId);
    }
    await searchAndOpen(ctx, BOT_MARK);
    await page.waitFor(`location.pathname === ${js(`/bots/${bot.agentId}`)}`, 10_000);
    await checkJump(ctx, "On a bot's page", BOT_MARK);
  },
};

const focusedLabel = `(() => {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return "";
  return el.getAttribute("aria-label") ?? el.querySelector("[title]")?.getAttribute("title") ?? el.textContent;
})()`;

const focusIn = (ctx: ScenarioContext, selector: string) =>
  succeeds(ctx.page.waitFor(`document.activeElement?.closest(${js(selector)}) != null`, 5_000));

const locationKeyboard: Scenario = {
  id: 69,
  name: "The Location popover's rows and New worktree form are reachable by keyboard",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Location keyboard thread");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    await openLocation(page);
    await moveToNewWorktree(page, "e2e/keys-69");
    await page.waitForSelector(WORKTREE_LOCATION, 20_000);
    await page.waitForGone(LOCATION_POPUP, 10_000);

    const filter = locationFilter(LOCATION_POPUP);
    const row = `${LOCATION_POPUP} button[data-row-main]`;
    await page.focus(LOCATION);
    await page.press("Enter");
    await page.waitForSelector(row, 5_000);
    check("Opening by keyboard focuses the filter", await focusIn(ctx, filter));

    const items = await page.eval(
      `[...document.querySelectorAll(${js(`${LOCATION_POPUP} [data-roving-item]:not(:disabled)`)})].map((el) => el.querySelector("[title]")?.getAttribute("title") ?? el.textContent)`,
    );
    const labels = Array.isArray(items) ? items.map(String) : [];
    const visited: Array<string> = [];
    for (let step = 0; step <= labels.length; step += 1) {
      await page.press("ArrowDown");
      visited.push(String(await page.eval(focusedLabel)));
    }
    check(
      "ArrowDown walks from the filter through every row and wraps",
      labels.length > 1 && visited.join("|") === [...labels, labels[0]].join("|"),
      { labels, visited },
    );
    const tabbable = await page.eval(
      `[...document.querySelectorAll(${js(`${LOCATION_POPUP} [data-roving-item]`)})].every((b) => b.getAttribute("tabindex") === "0")`,
    );
    check("Every row sets tabindex=0, which WebKit needs to Tab to a button", tabbable === true);

    await page.press("/");
    check("Slash returns to the filter", await focusIn(ctx, filter));
    await page.press("ArrowDown");
    await page.press("End");
    const last = String(await page.eval(focusedLabel));
    check("End focuses New worktree…", last.startsWith("New worktree…"), last);
    await page.press("Enter");
    const form = worktreeForm(LOCATION_POPUP);
    check("Enter opens the form on its branch field", await focusIn(ctx, `${form} input`));
    await ctx.shot("location-form-keyboard");
    await page.press("Escape");
    await page.waitForGone(form, 5_000);
    check(
      "Escape in the form returns to the list's filter",
      await focusIn(ctx, filter),
      await page.eval(`document.activeElement?.outerHTML.slice(0, 200) ?? "none"`),
    );

    await page.press("Escape");
    await page.waitForGone(LOCATION_POPUP, 5_000);
    check("Escape closes the popover and focuses the composer", await focusIn(ctx, COMPOSER));
  },
};

export const SEARCH_JUMP_SCENARIOS: ReadonlyArray<Scenario> = [searchJump, locationKeyboard];
