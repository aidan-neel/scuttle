import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle } from "./fixtures.ts";
import { asRecord, getNumber } from "./json.ts";
import {
  clickSidebarThread,
  js,
  openThread,
  openThreadsAsTabs,
  type Scenario,
  TAB,
  tabCount,
  TABLIST,
} from "./scenarioKit.ts";

const listMetrics = async (page: Page) => {
  const value = asRecord(
    await page.eval(`(() => {
      const list = document.querySelector(${js(TABLIST)});
      return { scrollLeft: list.scrollLeft, scrollWidth: list.scrollWidth, clientWidth: list.clientWidth };
    })()`),
    "tabList",
  );
  return {
    scrollLeft: getNumber(value, "scrollLeft"),
    scrollWidth: getNumber(value, "scrollWidth"),
    clientWidth: getNumber(value, "clientWidth"),
  };
};

const activeTabInView = (page: Page) =>
  page.eval(`(() => {
    const list = document.querySelector(${js(TABLIST)});
    const tab = list?.querySelector('[role="tab"][aria-selected="true"]');
    if (!tab) return false;
    const l = list.getBoundingClientRect(), t = tab.getBoundingClientRect();
    return t.left >= l.left - 1 && t.right <= l.right + 1;
  })()`);

const newThreadPinned = (page: Page) =>
  page.eval(`(() => {
    const list = document.querySelector(${js(TABLIST)});
    const plus = list.parentElement.querySelector(':scope > [aria-label="New thread"]');
    if (!plus || list.contains(plus)) return false;
    const actions = [...list.parentElement.lastElementChild.querySelectorAll("button")];
    const l = list.getBoundingClientRect(), p = plus.getBoundingClientRect();
    const clear = actions.every((button) => p.right <= button.getBoundingClientRect().left + 0.5);
    const hit = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2);
    return p.left >= l.right - 1 && p.right <= innerWidth && clear && plus.contains(hit);
  })()`);

// Headless Linux never autoscrolls, so the observable contract is that the default was prevented.
const MIDDLE_PROBE = `(() => {
  window.__middle = [];
  window.addEventListener("mousedown", (e) => {
    if (e.button === 1) window.__middle.push(e.defaultPrevented);
  });
})()`;

const visibleInactiveTab = async (page: Page) => {
  const found = await page.eval(`(() => {
    const list = document.querySelector(${js(TABLIST)});
    const l = list.getBoundingClientRect();
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    document.querySelectorAll("[data-e2e-tab]").forEach((el) => el.removeAttribute("data-e2e-tab"));
    const tab = tabs.find((el) => {
      const t = el.getBoundingClientRect();
      return el.getAttribute("aria-selected") !== "true" && t.left >= l.left && t.right <= l.right;
    });
    tab?.setAttribute("data-e2e-tab", "1");
    return tab !== undefined;
  })()`);
  return found === true ? '[data-e2e-tab="1"]' : null;
};

const READABLE_TAB_PX = 112;

const tabLabels = async (page: Page) =>
  asRecord(
    await page.eval(`(() => {
      const tabs = [...document.querySelectorAll(${js(TAB)})];
      const inactive = tabs.filter((tab) => tab.getAttribute("aria-selected") !== "true");
      return {
        narrowest: Math.min(...inactive.map((tab) => tab.getBoundingClientRect().width)),
        untitled: tabs.filter((tab) => !tab.title || !tab.textContent.includes(tab.title)).length,
      };
    })()`),
    "tabLabels",
  );

const tabOverflow: Scenario = {
  id: 24,
  name: "Overflowing tabs stay readable, reachable, and close by middle-click or context menu",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const ids: string[] = [];
    for (let i = 1; i <= 12; i += 1)
      ids.push(await createThread(h, fx, `Overflowing tab number ${i}`));
    await Promise.all(ids.map((id) => waitForIdle(h, id)));
    const first = ids[0];
    if (first === undefined) return;
    await openThread(ctx, first);
    await page.eval("localStorage.clear()");
    await page.resize(900, 800);
    await openThreadsAsTabs(ctx, ids);
    await Bun.sleep(400);
    const opened = await listMetrics(page);
    check("Twelve tabs overflow the tab bar", opened.scrollWidth > opened.clientWidth, opened);
    const labels = await tabLabels(page);
    check(
      "Inactive tabs keep a readable width instead of shrinking to stubs",
      getNumber(labels, "narrowest") >= READABLE_TAB_PX,
      labels,
    );
    check("Every tab shows its full title on hover", getNumber(labels, "untitled") === 0, labels);
    check("Newly opened tab is scrolled into view", (await activeTabInView(page)) === true, opened);
    check(
      "New thread button stays pinned beside the tabs with the last tab active",
      (await newThreadPinned(page)) === true,
    );
    await ctx.shot("overflow-end");

    await page.eval(
      `(() => { const list = document.querySelector(${js(TABLIST)}); list.scrollLeft = list.scrollWidth; })()`,
    );
    const firstHidden = await page.eval(`(() => {
      const list = document.querySelector(${js(TABLIST)});
      const tab = list.querySelector('[role="tab"]');
      return tab.getBoundingClientRect().left < list.getBoundingClientRect().left - 1;
    })()`);
    check("First tab starts off-screen", firstHidden === true, await listMetrics(page));
    await clickSidebarThread(page, first);
    await Bun.sleep(400);
    check(
      "Switching to an off-screen tab scrolls it into view",
      (await activeTabInView(page)) === true,
      await listMetrics(page),
    );
    check(
      "New thread button stays pinned beside the tabs with the first tab active",
      (await newThreadPinned(page)) === true,
      await listMetrics(page),
    );

    const before = await listMetrics(page);
    check("Bar rests at the start before wheeling", before.scrollLeft < 50, before);
    await page.scrollBy(TABLIST, 400);
    await Bun.sleep(400);
    const wheeled = await listMetrics(page);
    check(
      "Vertical mouse wheel scrolls the tab bar sideways",
      wheeled.scrollLeft > before.scrollLeft + 50,
      { before, wheeled },
    );

    await page.eval(MIDDLE_PROBE);
    const path = await page.eval("location.pathname");
    const count = await tabCount(ctx);
    const middle = await visibleInactiveTab(page);
    check("A scrolled inactive tab is available to click", middle !== null);
    if (middle === null) return;
    await page.click(middle, "middle");
    await Bun.sleep(400);
    check("Middle-click closes a tab in an overflowing bar", (await tabCount(ctx)) === count - 1, {
      count,
      after: await tabCount(ctx),
    });
    const prevented = await page.eval("window.__middle");
    check(
      "Middle mousedown is default-prevented (no autoscroll cursor)",
      Array.isArray(prevented) && prevented.length === 1 && prevented[0] === true,
      prevented,
    );
    check(
      "Closing an inactive tab keeps the current page",
      (await page.eval("location.pathname")) === path,
    );

    const right = await visibleInactiveTab(page);
    if (right === null) return;
    const beforeMenu = await tabCount(ctx);
    await page.click(right, "right");
    await page.waitFor(
      `[...document.querySelectorAll('[role="menuitem"]')].some((el) => el.textContent.trim() === "Close tab")`,
      3_000,
    );
    const item = await page.pick('[role="menuitem"]', { text: "Close tab", exact: true });
    if (item !== null) await page.click(item);
    await Bun.sleep(400);
    check("Context-menu close works on a scrolled tab", (await tabCount(ctx)) === beforeMenu - 1);
    check(
      "Context-menu close keeps the current page",
      (await page.eval("location.pathname")) === path,
    );
    check(
      "No close buttons inside any tab",
      (await page.count(`${TAB} button, ${TAB} [aria-label*="lose"]`)) === 0,
    );
    await ctx.shot("after-close");
  },
};

export const TAB_SCENARIOS: ReadonlyArray<Scenario> = [tabOverflow];
