import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle } from "./fixtures.ts";
import { asRecord, getString, records } from "./json.ts";
import { js, openThread, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const PARENT_TITLE = "Plain parent with a worker";
const HEADER_MENU = 'button[aria-label="Thread options"]';
const DIALOG = '[role="dialog"]';

const rowOf = (threadId: string) => `li[data-thread-id=${js(threadId)}]`;

const menuItemTexts = (page: Page) =>
  page.eval(
    `[...document.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent.trim())`,
  );

const waitForSettledDelegation = async (ctx: ScenarioContext, parent: string) => {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const list = records(
      await ctx.h.apiOk("GET", `/api/threads/${parent}/delegations`),
      "delegations",
    );
    const status = list[0] === undefined ? null : getString(list[0], "status", "delegation");
    if (status === "completed" || status === "needs_review") return status;
    await Bun.sleep(300);
  }
  return null;
};

const openWorkersFromMenu = async (ctx: ScenarioContext, where: string, child: string) => {
  const { page, check } = ctx;
  await page.waitFor(
    `[...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent.trim().startsWith("Workers"))`,
    5_000,
  );
  const items = await menuItemTexts(page);
  check(
    `${where} menu shows Workers with a count of 1`,
    JSON.stringify(items).includes('"Workers1"'),
    items,
  );
  const item = await page.pick('[role="menuitem"]', { text: "Workers" });
  if (item === null) return;
  await page.click(item);
  const row = `${DIALOG} button[data-worker-thread-id=${js(child)}]`;
  await page.waitForSelector(row, 5_000);
  const dialog = await page.text(DIALOG);
  check(
    `${where} opens the shared Workers modal for the thread`,
    dialog !== null && dialog.includes(`${PARENT_TITLE} workers`) && dialog.includes("1 worker"),
    dialog,
  );
  check(
    `${where} modal row shows the worker's title and status`,
    dialog !== null && dialog.includes("Plain worker") && dialog.includes("Done"),
    dialog,
  );
  await ctx.shot(`workers-from-${where.toLowerCase()}`);
  if (where === "Header") {
    await page.resize(320, 640);
    const readable = await page.eval(`(() => {
      const button = document.querySelector(${js(row)});
      const title = [...button.querySelectorAll("span")].find(el => el.textContent === "Plain worker");
      return title.scrollWidth <= title.clientWidth && button.scrollWidth <= button.clientWidth;
    })()`);
    check("The task title fits beside its key on a narrow screen", readable === true);
    await ctx.shot("workers-narrow");
  }

  await page.click(row);
  await page.waitFor(`location.pathname === ${js(`/threads/${child}`)}`, 10_000);
  check(`${where} modal row opens the worker thread`, true);
};

const plainThreadWorkers: Scenario = {
  id: 60,
  name: "A plain thread's workers open in the Workers modal from the sidebar and header menus",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const parent = await createThread(h, fx, PARENT_TITLE);
    const lonely = await createThread(h, fx, "Plain thread without workers");
    await Promise.all([waitForIdle(h, parent), waitForIdle(h, lonely)]);
    const delegation = asRecord(
      await h.apiOk("POST", `/api/threads/${parent}/delegations`, {
        title: "Plain worker",
        brief: "finish quickly",
      }),
      "delegation",
    );
    const child = getString(delegation, "childThreadId", "delegation");
    const settled = await waitForSettledDelegation(ctx, parent);
    check("The worker finishes before the page loads", settled !== null, settled);

    await openThread(ctx, parent);
    await page.waitForSelector(rowOf(parent), 10_000);
    await page.click(rowOf(parent), "right");
    await openWorkersFromMenu(ctx, "Sidebar", child);

    await page.waitForSelector(rowOf(lonely), 10_000);
    await page.click(rowOf(lonely), "right");
    await page.waitFor(`document.querySelector('[role="menuitem"]') !== null`, 3_000);
    const lonelyItems = await menuItemTexts(page);
    check(
      "A thread without workers has no Workers item",
      !JSON.stringify(lonelyItems).includes("Workers"),
      lonelyItems,
    );
    await page.press("Escape");

    await openThread(ctx, parent);
    await page.waitForSelector(HEADER_MENU, 10_000);
    await page.click(HEADER_MENU);
    await openWorkersFromMenu(ctx, "Header", child);

    await openThread(ctx, lonely);
    await page.waitForSelector(HEADER_MENU, 10_000);
    await page.click(HEADER_MENU);
    await page.waitFor(`document.querySelector('[role="menuitem"]') !== null`, 3_000);
    const lonelyHeaderItems = await menuItemTexts(page);
    check(
      "A thread without workers has no Workers item in its header menu",
      !JSON.stringify(lonelyHeaderItems).includes("Workers"),
      lonelyHeaderItems,
    );
    await page.press("Escape");
  },
};

export const THREAD_WORKER_SCENARIOS: ReadonlyArray<Scenario> = [plainThreadWorkers];
