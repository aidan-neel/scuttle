import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "./cdpDriver.ts";
import {
  addWorktree,
  createThread,
  getThreadDetail,
  gitWorktrees,
  threadOf,
  waitForIdle,
  waitForThread,
} from "./fixtures.ts";
import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import type { Harness } from "./harness.ts";
import { type JsonRecord, optString } from "./json.ts";
import { checkAnchoredModeSwitch, checkModesAtBottom, checkPopoverMorph } from "./popoverMorph.ts";
import {
  CHECKOUT,
  CHECKOUT_POPUP,
  chooseCheckoutMode,
  closeCheckout,
  clickPopupButton,
  COMPOSER,
  js,
  LOCATION,
  LOCATION_POPUP,
  moveToNewWorktree,
  openCheckout,
  openLocation,
  openThread,
  type Scenario,
  succeeds,
  typeInComposer,
  waitForStill,
} from "./scenarioKit.ts";
import { WORKTREE_SETTINGS_SCENARIOS } from "./scenariosWorktreeSettings.ts";

const realPath = (path: string) => NodeFS.realpathSync(path);

const ariaLabel = async (page: Page, selector: string): Promise<string> => {
  const value = await page.eval(
    `document.querySelector(${js(selector)})?.getAttribute("aria-label") ?? ""`,
  );
  return typeof value === "string" ? value : "";
};

const segmentTexts = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(
    `[...document.querySelectorAll(${js(`${CHECKOUT_POPUP} [role="radio"]`)})].map((el) => el.textContent.trim())`,
  );
  return Array.isArray(value) ? value.map(String) : [];
};

const newThreadCheckout: Scenario = {
  id: 16,
  name: "New-thread checkout and branch picker, and creating a thread in a new worktree",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.addInitScript(GPU_PROBE_STUB);
    const existing = addWorktree(fx, h, "e2e-existing-16");
    await page.goto(ctx.url("/"));
    await page.waitForSelector(CHECKOUT, 20_000);
    await page.eval(
      `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await page.goto(ctx.url("/"));
    await page.waitForSelector(CHECKOUT, 20_000);
    check(
      "Git project defaults to New worktree on its base branch",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: New worktree · main",
      await ariaLabel(page, CHECKOUT),
    );
    check("There is no separate branch chip", !(await page.exists('[aria-label^="Branch:"]')));
    await openCheckout(page);
    const modes = await segmentTexts(page);
    check(
      "One popover offers New worktree, Existing and Local",
      modes.join("|") === "New worktree|Existing|Local",
      modes,
    );
    check(
      "The same popover searches the base branch",
      await page.exists(`${CHECKOUT_POPUP} input[aria-label="Search branches"]`),
    );
    await checkModesAtBottom(ctx);
    await ctx.shot("checkout-popover");

    await checkAnchoredModeSwitch(ctx, "Existing");
    await checkModesAtBottom(ctx);
    const worktrees = `${CHECKOUT_POPUP} [aria-label="Worktrees"] [role="option"]`;
    const listed = await succeeds(page.waitForSelector(worktrees, 8_000));
    check("Existing worktree mode lists worktrees in the popover", listed);
    if (listed) {
      const options = await page.eval(
        `[...document.querySelectorAll(${js(worktrees)})].map((el) => el.textContent.trim())`,
      );
      check(
        "The list has the linked worktree, not the main checkout",
        Array.isArray(options) && options.includes("e2e-existing-16") && !options.includes("main"),
        options,
      );
      await waitForStill(page, CHECKOUT_POPUP);
      const entry = await page.pick(worktrees, { text: "e2e-existing-16", exact: true });
      if (entry !== null) await page.click(entry);
      await page.waitForGone(CHECKOUT_POPUP, 5_000);
      check(
        "Picking a worktree names it on the chip",
        (await ariaLabel(page, CHECKOUT)) === "Checkout: Existing worktree · e2e-existing-16",
        await ariaLabel(page, CHECKOUT),
      );
    }
    await openCheckout(page);
    await checkAnchoredModeSwitch(ctx, "Local");
    check(
      "Local checkout can be selected",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: Local checkout · main",
      await ariaLabel(page, CHECKOUT),
    );
    await chooseCheckoutMode(page, "New worktree");
    await closeCheckout(page);

    await typeInComposer(page, "Home new worktree thread");
    await page.press("Enter");
    await page.waitFor(`location.pathname.startsWith("/threads/")`, 15_000);
    const pathname = await page.eval("location.pathname");
    const id = String(pathname).slice("/threads/".length);
    const thread = threadOf(await waitForIdle(h, id));
    const worktreePath = optString(thread, "worktreePath");
    check("Thread created with worktree runtime", thread.runtime === "worktree", thread.runtime);
    check(
      "New worktree exists, is registered with git, and is the thread cwd",
      worktreePath !== undefined &&
        NodeFS.existsSync(worktreePath) &&
        gitWorktrees(fx.repoDir).map(realPath).includes(realPath(worktreePath)) &&
        realPath(String(thread.cwd)) === realPath(worktreePath) &&
        realPath(worktreePath) !== realPath(existing),
      { worktreePath, cwd: thread.cwd },
    );
    await page.waitForSelector(COMPOSER, 15_000);
    const chip = await succeeds(
      page.waitFor(
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label")?.startsWith("Location: Worktree")`,
        8_000,
      ),
    );
    check("Thread location chip shows Worktree", chip, await ariaLabel(page, LOCATION));
    await ctx.shot("new-worktree-thread");
  },
};

const popupText = async (page: Page): Promise<string> => {
  const value = await page.eval(`document.querySelector(${js(LOCATION_POPUP)})?.innerText ?? ""`);
  return typeof value === "string" ? value : "";
};

const threadMatches = (h: Harness, id: string, predicate: (thread: JsonRecord) => boolean) =>
  waitForThread(h, id, (detail) => predicate(threadOf(detail)), 20_000)
    .then(() => true)
    .catch(() => false);

const worktreeLocationPopover: Scenario = {
  id: 17,
  name: "Worktree location popover: handoff, switch back, attach, manage guards",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await page.addInitScript(GPU_PROBE_STUB);
    const readme = NodePath.join(fx.repoDir, "README.md");
    const original = NodeFS.readFileSync(readme, "utf8");
    const clean = addWorktree(fx, h, "e2e-clean-17");
    const dirty = addWorktree(fx, h, "e2e-dirty-17");
    NodeFS.writeFileSync(NodePath.join(dirty, "README.md"), "dirty worktree\n");
    try {
      const id = await createThread(h, fx, "Location popover thread");
      await waitForIdle(h, id);
      NodeFS.writeFileSync(readme, `${original}carried change\n`);
      await openThread(ctx, id);
      check(
        "Location chip shows Local on main",
        (await ariaLabel(page, LOCATION)) === "Location: Local · main",
      );
      await openLocation(page);
      await page
        .waitFor(
          `document.querySelector(${js(LOCATION_POPUP)})?.innerText.includes("Uncommitted")`,
          5_000,
        )
        .catch(() => undefined);
      const header = await popupText(page);
      check(
        "Popover header shows Local checkout with an Uncommitted badge",
        header.includes("Local checkout") && header.includes("Uncommitted"),
        header.slice(0, 200),
      );
      await ctx.shot("location-local");
      await checkPopoverMorph(ctx, "Switch branch", LOCATION_POPUP, () =>
        clickPopupButton(page, "Switch branch"),
      );
      await ctx.shot("location-switch-branch");
      await checkPopoverMorph(ctx, "Back to location", LOCATION_POPUP, () =>
        page.click(`${LOCATION_POPUP} button[aria-label="Back"]`),
      );

      await moveToNewWorktree(page, "e2e/handoff-17");
      const moved = await threadMatches(
        h,
        id,
        (t) => t.runtime === "worktree" && t.branch === "e2e/handoff-17",
      );
      check("Handoff moves the thread onto a new worktree branch", moved);
      const handoff = threadOf(await getThreadDetail(h, id));
      const handoffPath = optString(handoff, "worktreePath") ?? "";
      check(
        "Uncommitted change carried into the new worktree",
        handoffPath.length > 0 &&
          NodeFS.readFileSync(NodePath.join(handoffPath, "README.md"), "utf8").includes(
            "carried change",
          ),
        handoffPath,
      );
      await page.waitForGone(LOCATION_POPUP, 5_000).catch(() => undefined);
      const chip = await succeeds(
        page.waitFor(
          `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label") === "Location: Worktree · e2e/handoff-17"`,
          8_000,
        ),
      );
      check("Location chip shows the new worktree branch", chip, await ariaLabel(page, LOCATION));
      await ctx.shot("location-worktree");

      await openLocation(page);
      await clickPopupButton(page, "Switch to local checkout");
      check(
        "Switch to local checkout runs in the project root",
        await threadMatches(
          h,
          id,
          (t) => t.runtime === "local" && realPath(String(t.cwd)) === realPath(fx.repoDir),
        ),
      );
      await page.waitFor(
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label")?.startsWith("Location: Local") === true`,
        8_000,
      );

      await openLocation(page);
      await clickPopupButton(page, "Attach existing worktree");
      await clickPopupButton(page, "e2e/handoff-17");
      check(
        "Attach existing worktree moves the thread into that worktree",
        await threadMatches(
          h,
          id,
          (t) =>
            t.runtime === "worktree" &&
            typeof t.worktreePath === "string" &&
            realPath(t.worktreePath) === realPath(handoffPath),
        ),
      );
      await page.waitFor(
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label")?.startsWith("Location: Worktree")`,
        8_000,
      );

      await openLocation(page);
      await clickPopupButton(page, "Manage worktrees");
      await page.waitFor(
        `document.querySelector(${js(LOCATION_POPUP)})?.innerText.includes("e2e-dirty-17")`,
        8_000,
      );
      const rowText = async (branch: string) => {
        const value = await page.eval(`(() => {
          const rows = [...document.querySelectorAll(${js(`${LOCATION_POPUP} .rounded-row`)})];
          return rows.find((r) => r.innerText.includes(${js(branch)}))?.innerText ?? "";
        })()`);
        return typeof value === "string" ? value : "";
      };
      const inUse = await rowText("e2e/handoff-17");
      check("Worktree in use by this thread cannot be removed", inUse.includes("In use"), inUse);
      const dirtyRow = await rowText("e2e-dirty-17");
      check(
        "Dirty worktree is guarded with an Uncommitted badge",
        dirtyRow.includes("Uncommitted"),
        dirtyRow,
      );
      await ctx.shot("manage-worktrees");
      const remove = `${LOCATION_POPUP} [aria-label=${js(`Remove worktree ${NodePath.basename(clean)}`)}]`;
      check("Clean worktree offers a Remove button", await page.exists(remove));
      if (await page.exists(remove)) {
        await page.click(remove);
        await page.waitFor(
          `document.querySelector(${js(remove)})?.textContent.includes("Remove")`,
          3_000,
        );
        await page.click(remove);
        const gone = await succeeds(
          page.waitFor(
            `!(document.querySelector(${js(LOCATION_POPUP)})?.innerText.includes("e2e-clean-17"))`,
            10_000,
          ),
        );
        check("Confirmed remove deletes the clean worktree", gone && !NodeFS.existsSync(clean), {
          gone,
          exists: NodeFS.existsSync(clean),
        });
      }
      await page.press("Escape");
    } finally {
      NodeFS.writeFileSync(readme, original);
    }
  },
};

export const WORKTREE_SCENARIOS: ReadonlyArray<Scenario> = [
  newThreadCheckout,
  worktreeLocationPopover,
  ...WORKTREE_SETTINGS_SCENARIOS,
];
