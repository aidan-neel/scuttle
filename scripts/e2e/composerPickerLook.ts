import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle } from "./fixtures.ts";
import { isRecord } from "./json.ts";
import {
  CHECKOUT,
  CHECKOUT_POPUP,
  chooseLocationTab,
  closeCheckout,
  filterRows,
  js,
  LOCATION,
  LOCATION_POPUP,
  locationFilter,
  openCheckout,
  openLocation,
  openThread,
  type ScenarioContext,
  waitForStill,
} from "./scenarioKit.ts";

const BAR = "[data-composer-tray]";
const CLEAR = "rgba(0, 0, 0, 0)";
const SETTLE_MS = 250;
const FILTER = locationFilter(CHECKOUT_POPUP);
const CLEAR_FILTER = `${CHECKOUT_POPUP} button[aria-label="Clear filter"]`;
const ROWS = `${CHECKOUT_POPUP} button[data-row-main]`;

const fill = async (page: Page, selector: string) =>
  (await page.style(selector, ["background-color"]))["background-color"];

const washColor = async (page: Page) =>
  String(
    await page.eval(`(() => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.background = "var(--wash)";
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    })()`),
  );

/** A 2x capture of the union of the given elements, padded so shadows and the trigger stay in frame. */
const zoomOn = async (ctx: ScenarioContext, name: string, selectors: ReadonlyArray<string>) => {
  const rects = (await Promise.all(selectors.map((s) => ctx.page.rect(s)))).filter(
    (r) => r !== null,
  );
  if (rects.length === 0) return;
  const pad = 16;
  const left = Math.max(0, Math.min(...rects.map((r) => r.x)) - pad);
  const top = Math.max(0, Math.min(...rects.map((r) => r.y)) - pad);
  const right = Math.max(...rects.map((r) => r.x + r.width)) + pad;
  const bottom = Math.max(...rects.map((r) => r.y + r.height)) + pad;
  await ctx.zoom(name, { x: left, y: top, width: right - left, height: bottom - top }, 2);
};

/** Hovers a bar control, then opens and closes it by mouse: only the hover may show the secondary fill. */
export const checkBarFill = async (
  ctx: ScenarioContext,
  name: string,
  selector: string,
  shots?: string,
) => {
  const { page, check } = ctx;
  const wash = await washColor(page);
  await page.moveAway();
  await Bun.sleep(SETTLE_MS);
  const rest = await fill(page, selector);
  await page.hover(selector);
  await Bun.sleep(SETTLE_MS);
  const hovered = await fill(page, selector);
  if (shots !== undefined) await zoomOn(ctx, `bar-hover-${shots}`, [BAR]);

  await page.click(selector);
  await page.waitFor(`document.querySelector(${js(selector)})?.hasAttribute("data-popup-open")`);
  await page.moveAway();
  await Bun.sleep(SETTLE_MS);
  const open = await fill(page, selector);
  await page.click(selector);
  await page.waitFor(`!document.querySelector(${js(selector)})?.hasAttribute("data-popup-open")`);
  await page.moveAway();
  await Bun.sleep(SETTLE_MS);
  const after = await fill(page, selector);
  if (shots !== undefined) await zoomOn(ctx, `bar-after-click-${shots}`, [BAR]);

  check(
    `${name}: the secondary fill shows on hover only, never at rest, while open, or after closing`,
    rest === CLEAR && hovered === wash && open === CLEAR && after === CLEAR,
    { rest, hovered, wash, open, after },
  );
};

const filterPlaceholder = (page: Page, popup: string) =>
  page.eval(`document.querySelector(${js(locationFilter(popup))})?.placeholder ?? ""`);

const rowTitles = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(
    `[...document.querySelectorAll(${js(ROWS)})].map((el) => el.querySelector("[title]")?.getAttribute("title") ?? "")`,
  );
  return Array.isArray(value) ? value.map(String) : [];
};

/** Captures the checkout popover's filter in one theme: idle, filtered, empty, and cleared. */
export const checkCheckoutFilter = async (ctx: ScenarioContext, theme: string) => {
  const { page, check } = ctx;
  await openCheckout(page);
  await waitForStill(page, CHECKOUT_POPUP);
  check(
    "Worktree tab: the filter covers worktrees and branches",
    (await filterPlaceholder(page, CHECKOUT_POPUP)) === "Filter worktrees and branches",
  );
  await zoomOn(ctx, `checkout-worktree-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);

  await filterRows(page, CHECKOUT_POPUP, "feat");
  const filtered = await rowTitles(page);
  check(
    "Typing offers a clear button, filters the rows, and offers to create the typed name",
    (await page.exists(CLEAR_FILTER)) &&
      filtered.length > 1 &&
      filtered.every((name) => name.includes("feat")) &&
      filtered.includes("Create worktree “feat”"),
    filtered,
  );
  await zoomOn(ctx, `checkout-filter-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);

  await filterRows(page, CHECKOUT_POPUP, "feat-nothing-matches");
  await chooseLocationTab(page, CHECKOUT_POPUP, "Local");
  await waitForStill(page, CHECKOUT_POPUP);
  check(
    "Local tab: a query with no match says so and quotes it",
    (await filterPlaceholder(page, CHECKOUT_POPUP)) === "Filter branches" &&
      String(await page.text(CHECKOUT_POPUP)).includes("No branches match “feat-nothing-matches”"),
  );
  await zoomOn(ctx, `checkout-empty-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);

  await page.click(CLEAR_FILTER);
  await waitForStill(page, CHECKOUT_POPUP);
  const cleared = await page.eval(
    `({ value: document.querySelector(${js(FILTER)}).value, focused: document.activeElement?.outerHTML.slice(0, 160) ?? "none", inFilter: document.activeElement === document.querySelector(${js(FILTER)}) })`,
  );
  check(
    "Clear empties the filter, keeps focus in it, and lists every branch again",
    isRecord(cleared) &&
      cleared.value === "" &&
      cleared.inFilter === true &&
      (await page.count(ROWS)) > 1,
    cleared,
  );
  await closeCheckout(page);
};

/** Captures a local thread's Local tab, with its branch filter, in one theme. */
export const checkLocalBranchFilter = async (ctx: ScenarioContext, theme: string) => {
  const { h, fx, page, check } = ctx;
  const id = await createThread(h, fx, `Local branch look (${theme}) [silent]`);
  await waitForIdle(h, id);
  await openThread(ctx, id);
  await openLocation(page);
  await waitForStill(page, LOCATION_POPUP);
  const text = String(await page.text(LOCATION_POPUP));
  check(
    "A local thread opens on Local with its checkout status and a branch filter",
    (await filterPlaceholder(page, LOCATION_POPUP)) === "Filter branches" &&
      text.includes("Local checkout") &&
      text.includes("Branches"),
    text,
  );
  await zoomOn(ctx, `location-local-${theme}`, [LOCATION_POPUP, LOCATION]);
  await page.press("Escape");
  await page.waitForGone(LOCATION_POPUP, 5_000);
};
