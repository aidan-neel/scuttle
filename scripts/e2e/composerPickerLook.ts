import type { Page } from "./cdpDriver.ts";
import { createThread, waitForIdle } from "./fixtures.ts";
import { isRecord } from "./json.ts";
import {
  CHECKOUT,
  CHECKOUT_POPUP,
  chooseCheckoutMode,
  clickPopupButton,
  closeCheckout,
  js,
  LOCATION,
  LOCATION_POPUP,
  openCheckout,
  openLocation,
  openThread,
  type ScenarioContext,
  waitForStill,
} from "./scenarioKit.ts";

const BAR = "[data-composer-tray]";
const CLEAR = "rgba(0, 0, 0, 0)";
const SETTLE_MS = 250;
const SEARCH = (popup: string) => `${popup} input[role="combobox"]`;
const CLEAR_SEARCH = (popup: string) => `${popup} button[aria-label="Clear search"]`;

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

const searchHeader = (page: Page, popup: string) =>
  page.eval(`(() => {
    const popupBox = document.querySelector(${js(popup)}).getBoundingClientRect();
    const input = document.querySelector(${js(SEARCH(popup))});
    const header = input.parentElement;
    const box = header.getBoundingClientRect();
    const firstRow = document.querySelector(${js(`${popup} [role="option"]`)})?.getBoundingClientRect();
    return {
      placeholder: input.placeholder,
      fullBleed: Math.abs(box.left - popupBox.left) < 0.5 && Math.abs(box.right - popupBox.right) < 0.5,
      hairline: getComputedStyle(header).borderBottomWidth,
      gap: firstRow === undefined ? null : firstRow.top - box.bottom,
    };
  })()`);

const checkSearchHeader = async (
  ctx: ScenarioContext,
  where: string,
  popup: string,
  placeholder: string,
) => {
  const header = await searchHeader(ctx.page, popup);
  ctx.check(
    `${where}: a full-width search bar with a hairline, "${placeholder}", and room before the list`,
    isRecord(header) &&
      header.placeholder === placeholder &&
      header.fullBleed === true &&
      header.hairline === "1px" &&
      typeof header.gap === "number" &&
      header.gap >= 3,
    header,
  );
};

const typeQuery = async (page: Page, popup: string, text: string) => {
  await page.type(text);
  await waitForStill(page, popup);
  await Bun.sleep(150);
};

/** Captures the checkout popover's search in one theme: idle, filtered, empty, cleared, and Existing. */
export const checkCheckoutSearch = async (ctx: ScenarioContext, theme: string) => {
  const { page, check } = ctx;
  await openCheckout(page);
  await waitForStill(page, CHECKOUT_POPUP);
  await checkSearchHeader(ctx, "New worktree", CHECKOUT_POPUP, "Search base branch…");
  await zoomOn(ctx, `checkout-new-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);

  await typeQuery(page, CHECKOUT_POPUP, "feat");
  const filtered = await page.eval(
    `[...document.querySelectorAll(${js(`${CHECKOUT_POPUP} [role="option"]`)})].map((el) => el.textContent.trim())`,
  );
  check(
    "Typing swaps the count for a clear button, filters the branches, and highlights the first",
    (await page.exists(CLEAR_SEARCH(CHECKOUT_POPUP))) &&
      (await page.exists(`${CHECKOUT_POPUP} [role="option"]:first-child[data-highlighted]`)) &&
      Array.isArray(filtered) &&
      filtered.length > 0 &&
      filtered.every((name) => String(name).includes("feat")),
    filtered,
  );
  await zoomOn(ctx, `checkout-filter-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);

  await typeQuery(page, CHECKOUT_POPUP, "-nothing-matches");
  check(
    "A query with no match says so and quotes it",
    String(await page.text(CHECKOUT_POPUP)).includes("No branches match “feat-nothing-matches”"),
  );
  await zoomOn(ctx, `checkout-empty-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);

  await page.click(CLEAR_SEARCH(CHECKOUT_POPUP));
  await waitForStill(page, CHECKOUT_POPUP);
  check(
    "Clear empties the search, keeps focus in it, and lists every branch again",
    (await page.eval(
      `document.activeElement === document.querySelector(${js(SEARCH(CHECKOUT_POPUP))}) && document.activeElement.value === ""`,
    )) === true && (await page.count(`${CHECKOUT_POPUP} [role="option"]`)) > 1,
  );

  await chooseCheckoutMode(page, "Existing");
  await waitForStill(page, CHECKOUT_POPUP);
  await checkSearchHeader(ctx, "Existing", CHECKOUT_POPUP, "Search worktrees…");
  await zoomOn(ctx, `checkout-existing-${theme}`, [CHECKOUT_POPUP, CHECKOUT]);
  await chooseCheckoutMode(page, "New worktree");
  await closeCheckout(page);
};

/** Captures a local thread's Location → Switch branch search in one theme. */
export const checkSwitchBranchSearch = async (ctx: ScenarioContext, theme: string) => {
  const { h, fx, page } = ctx;
  const id = await createThread(h, fx, `Switch branch look (${theme}) [silent]`);
  await waitForIdle(h, id);
  await openThread(ctx, id);
  await openLocation(page);
  await clickPopupButton(page, "Switch branch");
  await page.waitForSelector(SEARCH(LOCATION_POPUP), 5_000);
  await waitForStill(page, LOCATION_POPUP);
  await checkSearchHeader(ctx, "Switch branch", LOCATION_POPUP, "Search branch…");
  await zoomOn(ctx, `location-branch-${theme}`, [LOCATION_POPUP, LOCATION]);
  await page.press("Escape");
  await page.waitForGone(LOCATION_POPUP, 5_000);
};
