import type { Page } from "./cdpDriver.ts";
import { checkBarFill, checkCheckoutFilter, checkLocalBranchFilter } from "./composerPickerLook.ts";
import { addWorktree, getThreadDetail, threadOf } from "./fixtures.ts";
import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import {
  checkCheckoutKeyboard,
  checkPopoverMorph,
  checkReducedMotionTabSwitch,
  checkTabsOnTop,
} from "./popoverMorph.ts";
import {
  CHECKOUT,
  CHECKOUT_POPUP,
  chooseLocationTab,
  COMPOSER,
  closeCheckout,
  filterRows,
  js,
  LOCATION,
  openCheckout,
  pickBaseBranch,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const PREFERENCES = "scuttle.preferences.v1";
const BAR = "[data-composer-tray]";
const PROJECT = `${BAR} [aria-label^="Project:"]`;
const MODEL = `${BAR} button:not([aria-label])`;
const APPROVALS = '[role="radiogroup"][aria-label="Approvals"]';
const CONTEXT = `${BAR} [aria-label^="Context window:"]`;
const LONG_BRANCH = "feat/unify-checkout-and-branch-into-one-picker-with-a-very-long-name";

const homeIn = async (ctx: ScenarioContext, theme: string) => {
  const { page } = ctx;
  await page.eval(
    `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: ${js(theme)} }))`,
  );
  await page.goto(ctx.url("/"));
  await page.waitForSelector(COMPOSER, 20_000);
  await page.click('button[aria-label="New thread"]');
  await page.waitFor(`location.pathname === "/"`, 10_000);
  await page.waitForSelector(CHECKOUT, 20_000);
  await Bun.sleep(600);
};

const createBranch = (dir: string, name: string) => {
  const result = Bun.spawnSync(["git", "branch", name], { cwd: dir, stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`git branch failed: ${result.stderr.toString()}`);
};

const barButtons = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(
    `[...document.querySelectorAll(${js(`${BAR} button`)})].map((el) => el.getAttribute("aria-label") ?? "model")`,
  );
  return Array.isArray(value) ? value.map(String) : [];
};

const checkApprovals = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.click(MODEL);
  await page.waitForSelector(APPROVALS, 5_000);
  const radios = `${APPROVALS} [role="radio"]`;
  const labels = await page.eval(
    `[...document.querySelectorAll(${js(radios)})].map((el) => el.textContent.trim() + (el.getAttribute("aria-checked") === "true" ? "*" : ""))`,
  );
  check(
    "The model picker holds Approvals with Ask, Edits, Auto and Full, Auto on",
    Array.isArray(labels) && labels.join("|") === "Ask|Edits|Auto*|Full",
    labels,
  );
  const ask = await page.pick(radios, { text: "Ask", exact: true });
  if (ask !== null) await page.click(ask);
  await page.waitFor(
    `[...document.querySelectorAll(${js(radios)})].some((el) => el.textContent.trim() === "Ask" && el.getAttribute("aria-checked") === "true")`,
    5_000,
  );
  await Bun.sleep(400);
  await ctx.shot("model-approvals");
  await page.press("Escape");
  await page.waitForGone(APPROVALS, 5_000);
  check(
    "The model trigger announces the approvals mode",
    (await page.text(MODEL))?.includes("approvals Ask") === true,
    await page.text(MODEL),
  );
};

const checkNarrow = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const size = await page.eval("[window.innerWidth, window.innerHeight]");
  await page.resize(800, 900);
  await Bun.sleep(500);
  const fit = await page.eval(`(() => {
    const bar = document.querySelector(${js(BAR)}).getBoundingClientRect();
    const buttons = [...document.querySelectorAll(${js(`${BAR} button`)})];
    const edges = buttons.map((el) => el.getBoundingClientRect().right);
    const pageFits = document.documentElement.scrollWidth <= window.innerWidth;
    return { page: pageFits, bar: Math.max(...edges) <= bar.right + 0.5 };
  })()`);
  check(
    "At 800px the bar fits without sideways overflow",
    js(fit) === js({ page: true, bar: true }),
    fit,
  );
  await ctx.shot("home-narrow");
  if (Array.isArray(size)) await page.resize(Number(size[0]), Number(size[1]));
  await Bun.sleep(300);
};

const composerPickers: Scenario = {
  id: 80,
  name: "Composer bar: project, checkout with branch, and model with approvals",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.addInitScript(GPU_PROBE_STUB);
    createBranch(fx.repoDir, LONG_BRANCH);
    addWorktree(fx, h, "e2e-existing-80");
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await page.eval(
      `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await homeIn(ctx, "obsidian");

    await openCheckout(page);
    await pickBaseBranch(page, LONG_BRANCH);
    check(
      "The checkout chip announces the mode and the long branch",
      (await page.eval(`document.querySelector(${js(CHECKOUT)}).getAttribute("aria-label")`)) ===
        `Checkout: New worktree from ${LONG_BRANCH}`,
    );
    const buttons = await barButtons(page);
    check(
      "Home bar has three controls: project, checkout, model",
      buttons.length === 3 &&
        buttons[0]?.startsWith("Project:") === true &&
        buttons[1]?.startsWith("Checkout:") === true &&
        buttons[2] === "model",
      buttons,
    );

    await checkBarFill(ctx, "Project", PROJECT);
    await checkBarFill(ctx, "Checkout", CHECKOUT, "dark");
    await checkBarFill(ctx, "Model", MODEL);
    await ctx.shot("home-dark-after-click");
    await page.moveAway();
    check(
      "A mouse click leaves no focus ring on the bar",
      (await page.eval(
        `[...document.querySelectorAll(${js(`${BAR} button`)})].every((el) => !el.matches(":focus-visible"))`,
      )) === true,
    );

    await openCheckout(page);
    await checkTabsOnTop(ctx);
    await ctx.shot("checkout-popover");
    await filterRows(page, CHECKOUT_POPUP, "e2e-existing-80");
    await checkPopoverMorph(ctx, "Local tab", CHECKOUT_POPUP, () =>
      chooseLocationTab(page, CHECKOUT_POPUP, "Local"),
    );
    await ctx.shot("checkout-popover-local");
    await checkReducedMotionTabSwitch(ctx, "Worktree");
    await closeCheckout(page);
    await checkCheckoutFilter(ctx, "dark");
    await openCheckout(page);
    await checkCheckoutKeyboard(ctx, LONG_BRANCH);
    await checkApprovals(ctx);
    await checkNarrow(ctx);

    await typeInComposer(page, "Composer pickers thread");
    await page.press("Enter");
    await page.waitFor(`location.pathname.startsWith("/threads/")`, 15_000);
    const id = String(await page.eval("location.pathname")).slice("/threads/".length);
    const thread = threadOf(await getThreadDetail(h, id));
    check(
      "The thread starts in a new worktree and asks before tools run",
      thread.runtime === "worktree" && thread.runtimeMode === "approval-required",
      { runtime: thread.runtime, runtimeMode: thread.runtimeMode },
    );
    await page.waitForSelector(LOCATION, 20_000);
    const threadButtons = await barButtons(page);
    check(
      "Thread bar has the location and the model, and no approvals chip",
      threadButtons[0]?.startsWith("Location: ") === true &&
        threadButtons[0].includes(", worktree") &&
        threadButtons.includes("model") &&
        !threadButtons.some((label) => label.startsWith("Approvals")),
      threadButtons,
    );
    await checkBarFill(ctx, "Location", LOCATION);
    await page.waitForSelector(CONTEXT, 20_000);
    await checkBarFill(ctx, "Context window", CONTEXT, "context-dark");
    await ctx.shot("thread-dark");
    await checkLocalBranchFilter(ctx, "dark");

    await homeIn(ctx, "daylight");
    await ctx.shot("home-light");
    await checkBarFill(ctx, "Checkout (Daylight)", CHECKOUT, "light");
    await checkCheckoutFilter(ctx, "light");
    await openCheckout(page);
    await checkTabsOnTop(ctx);
    await ctx.shot("checkout-popover-light");
    await closeCheckout(page);
    await checkLocalBranchFilter(ctx, "light");
    await page.goto(ctx.url(`/threads/${id}`));
    await page.waitForSelector(CONTEXT, 20_000);
    await checkBarFill(ctx, "Context window (Daylight)", CONTEXT, "context-light");
    await homeIn(ctx, "obsidian");
  },
};

export const COMPOSER_PICKER_SCENARIOS: ReadonlyArray<Scenario> = [composerPickers];
