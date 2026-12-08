import type { Page } from "./cdpDriver.ts";
import { isRecord } from "./json.ts";
import {
  CHECKOUT,
  CHECKOUT_POPUP,
  chooseLocationTab,
  COMPOSER,
  filterRows,
  js,
  locationFilter,
  type LocationTab,
  locationTabs,
  openCheckout,
  pickBaseBranch,
  type ScenarioContext,
  succeeds,
  worktreeForm,
} from "./scenarioKit.ts";

const TABS = locationTabs(CHECKOUT_POPUP);

const SAMPLE_MS = 700;

/** Checks that the Local | Worktree switcher heads the checkout popover, above the filter. */
export const checkTabsOnTop = async (ctx: ScenarioContext) => {
  const layout = await ctx.page.eval(`(() => {
    const box = document.querySelector(${js(CHECKOUT_POPUP)}).getBoundingClientRect();
    const tabs = document.querySelector(${js(TABS)}).getBoundingClientRect();
    const filter = document.querySelector(${js(locationFilter(CHECKOUT_POPUP))}).getBoundingClientRect();
    const header = tabs.top - box.top;
    return { header, tabsBottom: tabs.bottom, filterTop: filter.top, ok: header <= 8 && filter.top >= tabs.bottom };
  })()`);
  ctx.check(
    "The Local | Worktree switcher sits at the top, above the filter",
    isRecord(layout) && layout.ok === true,
    layout,
  );
};

/** Runs a view switch inside an upward popover: its bottom edge stays put while the height morphs. */
export const checkPopoverMorph = async (
  ctx: ScenarioContext,
  label: string,
  popup: string,
  during: () => Promise<void>,
) => {
  const { page, check } = ctx;
  const samples = await page.sampleRect(popup, SAMPLE_MS, during);
  const resized = samples.maxHeight - samples.minHeight > 1;
  check(
    `${label}: the popover keeps its bottom edge on every frame and morphs its height`,
    samples.samples > 10 && samples.bottomDrift <= 0.5 && resized && samples.distinctHeights >= 3,
    samples,
  );
};

/** Switches the checkout tab under `prefers-reduced-motion: reduce`: the height must jump with no in-between frames. */
export const checkReducedMotionTabSwitch = async (ctx: ScenarioContext, tab: LocationTab) => {
  const { page, check } = ctx;
  await page.emulateReducedMotion(true);
  const popup = await page.sampleRect(CHECKOUT_POPUP, SAMPLE_MS, () =>
    chooseLocationTab(page, CHECKOUT_POPUP, tab),
  );
  await page.emulateReducedMotion(false);
  check(
    `${tab} with reduced motion: the height changes in one step, bottom still anchored`,
    popup.maxHeight - popup.minHeight > 1 &&
      popup.distinctHeights === 2 &&
      popup.bottomDrift <= 0.5,
    popup,
  );
};

const focused = async (page: Page) =>
  String(
    await page.eval(
      `(() => { const el = document.activeElement; return el ? (el.getAttribute("aria-label") ?? el.textContent.trim()) : ""; })()`,
    ),
  );

const focusIn = (page: Page, selector: string) =>
  succeeds(page.waitFor(`document.activeElement?.closest(${js(selector)}) != null`, 5_000));

const checkedTab = (page: Page, tab: LocationTab) =>
  page.waitFor(
    `document.querySelector(${js(`${TABS} [aria-checked="true"]`)})?.textContent.startsWith(${js(tab)})`,
    5_000,
  );

/** Drives the open checkout popover by keyboard and checks where focus lands once it closes. */
export const checkCheckoutKeyboard = async (ctx: ScenarioContext, base: string) => {
  const { page, check } = ctx;
  const filter = locationFilter(CHECKOUT_POPUP);
  check(
    "Opening the checkout popover focuses the filter",
    await focusIn(page, filter),
    await focused(page),
  );

  await page.press("ArrowDown");
  check(
    "ArrowDown moves from the filter to the first row",
    await focusIn(page, `${CHECKOUT_POPUP} [data-row-main]`),
    await focused(page),
  );
  await page.press("/");
  check("Slash returns to the filter", await focusIn(page, filter), await focused(page));

  await page.press("Tab", ["Shift"]);
  const onTabs = await focused(page);
  check("Shift+Tab moves from the filter to the switcher", onTabs.startsWith("Worktree"), onTabs);
  await page.press("ArrowLeft");
  await checkedTab(page, "Local");
  const afterArrow = await focused(page);
  check(
    "ArrowLeft selects Local and keeps focus on the switcher",
    afterArrow === "Local",
    afterArrow,
  );
  await page.press("ArrowRight");
  await checkedTab(page, "Worktree");

  await page.press("n", ["Alt"]);
  const form = worktreeForm(CHECKOUT_POPUP);
  check(
    "Alt+N opens the New worktree form on its branch field",
    await focusIn(page, `${form} input`),
    { form: await page.exists(form), focused: await focused(page) },
  );
  await page.press("Escape");
  await page.waitForGone(form, 5_000);
  check(
    "Esc in the form returns to the list's filter",
    await focusIn(page, filter),
    await focused(page),
  );

  await page.press("Escape");
  await page.waitForGone(CHECKOUT_POPUP, 5_000);
  check(
    "Esc closes the popover and returns focus to its trigger",
    await focusIn(page, CHECKOUT),
    await focused(page),
  );

  await openCheckout(page);
  await pickBaseBranch(page, base);
  check(
    "A mouse pick closes the popover and returns focus to the composer",
    await focusIn(page, COMPOSER),
    await focused(page),
  );

  await openCheckout(page);
  await filterRows(page, CHECKOUT_POPUP, base);
  await page.press("Enter");
  await page.waitForGone(CHECKOUT_POPUP, 5_000);
  check(
    "A keyboard pick returns focus to the trigger",
    await focusIn(page, CHECKOUT),
    await focused(page),
  );
};
