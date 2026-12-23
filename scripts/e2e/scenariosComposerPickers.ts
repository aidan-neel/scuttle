import type { Page } from "./cdpDriver.ts";
import { checkBarFill, checkLocalBranchFilter } from "./composerPickerLook.ts";
import { getThreadDetail, threadOf } from "./fixtures.ts";
import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import {
  CHECKOUT,
  COMPOSER,
  js,
  LOCATION,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const PREFERENCES = "scuttle.preferences.v1";
const BAR = "[data-composer-tray]";
const PROJECT = `${BAR} [aria-label^="Project:"]`;
const MODEL = `${BAR} button:not([aria-label])`;
const CONTEXT = `${BAR} [aria-label^="Context window:"]`;

const homeIn = async (ctx: ScenarioContext, theme: string) => {
  const { page } = ctx;
  await page.eval(
    `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: ${js(theme)} }))`,
  );
  await page.goto(ctx.url("/"));
  await page.waitForSelector(COMPOSER, 20_000);
  await page.click('button[aria-label="New thread"]');
  await page.waitFor(`location.pathname === "/"`, 10_000);
  await page.waitForSelector(PROJECT, 20_000);
  await Bun.sleep(600);
};

const barButtons = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(
    `[...document.querySelectorAll(${js(`${BAR} button`)})].map((el) => el.getAttribute("aria-label") ?? "model")`,
  );
  return Array.isArray(value) ? value.map(String) : [];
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
  name: "Composer bar: project and model, automatic worktree on submit",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.addInitScript(GPU_PROBE_STUB);
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await page.eval(
      `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await homeIn(ctx, "obsidian");

    const buttons = await barButtons(page);
    check(
      "Home bar has project and model controls without a manual checkout picker",
      buttons.map((name) => name.replace(/^Project: .+/, "Project")).join() ===
        "Add context,Project,model,Dictate,Send message" && !(await page.exists(CHECKOUT)),
      buttons,
    );

    await checkBarFill(ctx, "Project", PROJECT);
    await checkBarFill(ctx, "Model", MODEL);
    await ctx.shot("home-dark-after-click");
    await page.moveAway();
    check(
      "A mouse click leaves no focus ring on the bar",
      (await page.eval(
        `[...document.querySelectorAll(${js(`${BAR} button`)})].every((el) => !el.matches(":focus-visible"))`,
      )) === true,
    );

    await checkNarrow(ctx);

    await typeInComposer(page, "Composer pickers thread");
    await page.press("Enter");
    await page.waitFor(
      `location.pathname.startsWith("/threads/") && !location.pathname.startsWith("/threads/pending-")`,
      15_000,
    );
    const id = String(await page.eval("location.pathname")).slice("/threads/".length);
    const thread = threadOf(await getThreadDetail(h, id));
    check(
      "The thread starts in a new worktree with full access",
      thread.runtime === "worktree" && thread.runtimeMode === "full-access",
      { runtime: thread.runtime, runtimeMode: thread.runtimeMode },
    );
    await page.waitForSelector(LOCATION, 20_000);
    await page.waitForGone("[data-home-hero]", 5_000);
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
    await checkLocalBranchFilter(ctx, "light");
    await page.goto(ctx.url(`/threads/${id}`));
    await page.waitForSelector(CONTEXT, 20_000);
    await checkBarFill(ctx, "Context window (Daylight)", CONTEXT, "context-light");
    await homeIn(ctx, "obsidian");
  },
};

export const COMPOSER_PICKER_SCENARIOS: ReadonlyArray<Scenario> = [composerPickers];
