import type { Page } from "./cdpDriver.ts";
import { isRecord } from "./json.ts";
import { CHECKOUT_POPUP, chooseCheckoutMode, js, type ScenarioContext } from "./scenarioKit.ts";

const MODES = `${CHECKOUT_POPUP} [role="radiogroup"][aria-label="Checkout"]`;

const SAMPLE_MS = 700;

/** Checks that the mode switcher is the checkout popover's footer, below the body and flush with its bottom edge. */
export const checkModesAtBottom = async (ctx: ScenarioContext) => {
  const layout = await ctx.page.eval(`(() => {
    const popup = document.querySelector(${js(CHECKOUT_POPUP)});
    const box = popup.getBoundingClientRect();
    const body = popup.firstElementChild.getBoundingClientRect();
    const modes = document.querySelector(${js(MODES)}).getBoundingClientRect();
    const footer = box.bottom - modes.bottom;
    return { bodyBottom: body.bottom, modesTop: modes.top, footer, ok: modes.top >= body.bottom && footer <= 8 };
  })()`);
  ctx.check(
    "The checkout mode switcher sits at the bottom, below the list",
    isRecord(layout) && layout.ok === true,
    layout,
  );
};

/** Switches the checkout mode while sampling every frame: the switcher must not move while the popover morphs. */
export const checkAnchoredModeSwitch = async (ctx: ScenarioContext, segment: string) => {
  const { page, check } = ctx;
  const [popup, modes] = await Promise.all([
    page.sampleRect(CHECKOUT_POPUP, SAMPLE_MS),
    page.sampleRect(MODES, SAMPLE_MS, () => chooseCheckoutMode(page, segment)),
  ]);
  check(
    `${segment}: the mode switcher and popover bottom keep their exact position on every frame`,
    modes.samples > 10 &&
      popup.samples > 10 &&
      modes.maxY - modes.minY <= 0.5 &&
      popup.bottomDrift <= 0.5,
    { modes, popup },
  );
  check(
    `${segment}: the popover height morphs through in-between frames`,
    popup.maxHeight - popup.minHeight > 1 && popup.distinctHeights >= 3,
    popup,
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

/** Switches the checkout mode under `prefers-reduced-motion: reduce`: the height must jump with no in-between frames. */
export const checkReducedMotionModeSwitch = async (ctx: ScenarioContext, segment: string) => {
  const { page, check } = ctx;
  await page.emulateReducedMotion(true);
  const popup = await page.sampleRect(CHECKOUT_POPUP, SAMPLE_MS, () =>
    chooseCheckoutMode(page, segment),
  );
  await page.emulateReducedMotion(false);
  check(
    `${segment} with reduced motion: the height changes in one step, bottom still anchored`,
    popup.maxHeight - popup.minHeight > 1 &&
      popup.distinctHeights === 2 &&
      popup.bottomDrift <= 0.5,
    popup,
  );
};

const focused = (page: Page) =>
  page.eval(
    `(() => { const el = document.activeElement; return el ? (el.getAttribute("aria-label") ?? el.textContent.trim()) : null; })()`,
  );

/** Drives the open checkout popover by keyboard: search focus, Tab into the footer, arrow keys, Esc. */
export const checkCheckoutKeyboard = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const onOpen = await focused(page);
  check("Opening the checkout popover focuses branch search", onOpen === "Search branches", onOpen);
  await page.press("Tab");
  const afterTab = await focused(page);
  check(
    "Tab moves from the search to the mode switcher at the bottom",
    afterTab === "New worktree",
    afterTab,
  );
  await page.press("ArrowRight");
  await page.waitFor(
    `document.querySelector(${js(`${MODES} [aria-checked="true"]`)})?.textContent.trim() === "Existing"`,
    5_000,
  );
  const afterArrow = await focused(page);
  check(
    "ArrowRight selects Existing and keeps focus on the switcher",
    afterArrow === "Existing",
    afterArrow,
  );
  await page.press("ArrowLeft");
  await page.waitFor(
    `document.querySelector(${js(`${MODES} [aria-checked="true"]`)})?.textContent.trim() === "New worktree"`,
    5_000,
  );
  await page.press("Escape");
  await page.waitForGone(CHECKOUT_POPUP, 5_000);
  const afterEscape = await focused(page);
  check(
    "Esc closes the popover and returns focus to the checkout chip",
    String(afterEscape).startsWith("Checkout:"),
    afterEscape,
  );
};
