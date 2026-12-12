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
import { checkPopoverMorph, checkTabsOnTop } from "./popoverMorph.ts";
import {
  CHECKOUT,
  CHECKOUT_POPUP,
  chooseLocationTab,
  clickRow,
  clickRowAction,
  COMPOSER,
  filterRows,
  findRow,
  js,
  LOCAL_LOCATION,
  LOCATION,
  LOCATION_POPUP,
  locationFilter,
  locationTabs,
  moveToNewWorktree,
  openCheckout,
  openLocation,
  openThread,
  openWorktreeForm,
  rowActions,
  rowText,
  type Scenario,
  succeeds,
  typeInComposer,
  WORKTREE_LOCATION,
  worktreeForm,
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
    `[...document.querySelectorAll(${js(`${locationTabs(CHECKOUT_POPUP)} [role="radio"]`)})].map((el) => el.textContent.trim().replace(/\\d+$/, ""))`,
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
    await page.waitForSelector(COMPOSER, 20_000);
    await page.eval(
      `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await page.click('button[aria-label="New thread"]');
    await page.waitForSelector(CHECKOUT, 20_000);
    check(
      "Git project defaults to New worktree on its base branch",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: New worktree from main",
      await ariaLabel(page, CHECKOUT),
    );
    check("There is no separate branch chip", !(await page.exists('[aria-label^="Branch:"]')));
    await openCheckout(page);
    const tabs = await segmentTexts(page);
    check("One popover offers Local and Worktree", tabs.join("|") === "Local|Worktree", tabs);
    check(
      "The same popover filters worktrees and base branches",
      await page.exists(
        `${locationFilter(CHECKOUT_POPUP)}[aria-label="Filter worktrees and branches"]`,
      ),
    );
    await checkTabsOnTop(ctx);
    await ctx.shot("checkout-popover");

    const listed = await succeeds(findRow(page, CHECKOUT_POPUP, "e2e-existing-16", "Worktrees"));
    check("The Worktree tab lists the linked worktree", listed);
    check(
      "The main checkout is not listed as a worktree",
      (await rowText(page, CHECKOUT_POPUP, "main", "Worktrees")) === "",
    );
    await filterRows(page, CHECKOUT_POPUP, "e2e-existing-16");
    await checkPopoverMorph(ctx, "Local tab", CHECKOUT_POPUP, () =>
      chooseLocationTab(page, CHECKOUT_POPUP, "Local"),
    );
    await checkPopoverMorph(ctx, "Worktree tab", CHECKOUT_POPUP, () =>
      chooseLocationTab(page, CHECKOUT_POPUP, "Worktree"),
    );
    await clickRow(page, CHECKOUT_POPUP, "e2e-existing-16", "Worktrees");
    await page.waitForGone(CHECKOUT_POPUP, 5_000);
    check(
      "Picking a worktree names it on the chip",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: Existing worktree e2e-existing-16",
      await ariaLabel(page, CHECKOUT),
    );

    await openCheckout(page);
    await chooseLocationTab(page, CHECKOUT_POPUP, "Local");
    await clickRow(page, CHECKOUT_POPUP, "main", "Branches");
    await page.waitForGone(CHECKOUT_POPUP, 5_000);
    check(
      "Local checkout can be selected",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: Local checkout main",
      await ariaLabel(page, CHECKOUT),
    );

    await openCheckout(page);
    await chooseLocationTab(page, CHECKOUT_POPUP, "Worktree");
    await filterRows(page, CHECKOUT_POPUP, "e2e/named-16");
    await clickRow(page, CHECKOUT_POPUP, "Create worktree “e2e/named-16”");
    await page.waitForGone(CHECKOUT_POPUP, 5_000);
    check(
      "A typed name sets the new worktree's branch",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: New worktree e2e/named-16 from main",
      await ariaLabel(page, CHECKOUT),
    );

    await typeInComposer(page, "Home new worktree thread");
    await page.press("Enter");
    await page.waitFor(`location.pathname.startsWith("/threads/")`, 15_000);
    const pathname = await page.eval("location.pathname");
    const id = String(pathname).slice("/threads/".length);
    const thread = threadOf(await waitForIdle(h, id));
    const worktreePath = optString(thread, "worktreePath");
    check("Thread created with worktree runtime", thread.runtime === "worktree", thread.runtime);
    check("Thread runs on the typed branch", thread.branch === "e2e/named-16", thread.branch);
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
    const chip = await succeeds(page.waitForSelector(WORKTREE_LOCATION, 8_000));
    check("Thread location chip shows a worktree", chip, await ariaLabel(page, LOCATION));
    await ctx.shot("new-worktree-thread");
  },
};

const threadMatches = (h: Harness, id: string, predicate: (thread: JsonRecord) => boolean) =>
  waitForThread(h, id, (detail) => predicate(threadOf(detail)), 20_000)
    .then(() => true)
    .catch(() => false);

const worktreeLocationPopover: Scenario = {
  id: 17,
  name: "Worktree location popover: handoff, move to local, attach, remove guards",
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
      const dirtyChip = await succeeds(
        page.waitForSelector(
          `${LOCATION}[aria-label="Location: main, local checkout, uncommitted changes"]`,
          8_000,
        ),
      );
      check(
        "Location chip shows main on the local checkout with uncommitted changes",
        dirtyChip,
        await ariaLabel(page, LOCATION),
      );
      await openLocation(page);
      const header = String(await page.text(LOCATION_POPUP));
      check(
        "The Local tab shows the local checkout with its uncommitted count",
        header.includes("Local checkout") && /\d+ uncommitted/.test(header),
        header.slice(0, 200),
      );
      await ctx.shot("location-local");
      await filterRows(page, LOCATION_POPUP, "e2e-clean-17");
      await checkPopoverMorph(ctx, "Worktree tab", LOCATION_POPUP, () =>
        chooseLocationTab(page, LOCATION_POPUP, "Worktree"),
      );
      await ctx.shot("location-worktree-tab");
      await checkPopoverMorph(ctx, "Back to Local", LOCATION_POPUP, () =>
        chooseLocationTab(page, LOCATION_POPUP, "Local"),
      );

      await openWorktreeForm(page, LOCATION_POPUP);
      check(
        "The New worktree form brings uncommitted changes by default",
        await page.exists(
          `${worktreeForm(LOCATION_POPUP)} [role="switch"][aria-label^="Bring "][aria-checked="true"]`,
        ),
      );
      check(
        "The New worktree button seeds the branch field with the filter text",
        (await page.eval(
          `document.querySelector(${js(`${worktreeForm(LOCATION_POPUP)} input`)})?.value`,
        )) === "e2e-clean-17",
      );
      await ctx.shot("location-new-worktree");
      await page.press("Escape");
      await page.waitForGone(worktreeForm(LOCATION_POPUP), 5_000);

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
        page.waitForSelector(
          `${LOCATION}[aria-label^="Location: e2e/handoff-17, worktree"]`,
          8_000,
        ),
      );
      check("Location chip shows the new worktree branch", chip, await ariaLabel(page, LOCATION));
      await ctx.shot("location-worktree");

      await openLocation(page);
      await chooseLocationTab(page, LOCATION_POPUP, "Local");
      await clickRow(page, LOCATION_POPUP, "Move this thread to the local checkout");
      check(
        "Move to the local checkout runs in the project root",
        await threadMatches(
          h,
          id,
          (t) => t.runtime === "local" && realPath(String(t.cwd)) === realPath(fx.repoDir),
        ),
      );
      await page.waitForSelector(LOCAL_LOCATION, 8_000);

      await openLocation(page);
      await chooseLocationTab(page, LOCATION_POPUP, "Worktree");
      await clickRow(page, LOCATION_POPUP, "e2e/handoff-17", "Worktrees");
      check(
        "Picking an existing worktree moves the thread into it",
        await threadMatches(
          h,
          id,
          (t) =>
            t.runtime === "worktree" &&
            typeof t.worktreePath === "string" &&
            realPath(t.worktreePath) === realPath(handoffPath),
        ),
      );
      await page.waitForSelector(WORKTREE_LOCATION, 8_000);

      await openLocation(page);
      const current = await findRow(page, LOCATION_POPUP, "e2e/handoff-17", "Worktrees");
      const currentActions = await rowActions(page, LOCATION_POPUP, "e2e/handoff-17", "Worktrees");
      check(
        "The thread's own worktree is marked current and cannot be removed",
        (await page.exists(`${current}[aria-current="true"]`)) && currentActions.length === 0,
        currentActions,
      );
      const dirtyRow = await rowText(page, LOCATION_POPUP, "e2e-dirty-17", "Worktrees");
      check(
        "Dirty worktree is guarded with an Uncommitted badge",
        dirtyRow.includes("Uncommitted"),
        dirtyRow,
      );
      await ctx.shot("worktree-rows");
      const folder = NodePath.basename(clean);
      const cleanActions = await rowActions(page, LOCATION_POPUP, "e2e-clean-17", "Worktrees");
      check(
        "Clean worktree offers a Remove button",
        cleanActions.includes(`Remove worktree ${folder}`),
        cleanActions,
      );
      await clickRowAction(
        page,
        LOCATION_POPUP,
        "e2e-clean-17",
        `Remove worktree ${folder}`,
        "Worktrees",
      );
      await clickRowAction(
        page,
        LOCATION_POPUP,
        "e2e-clean-17",
        `Confirm removing worktree ${folder}`,
        "Worktrees",
      );
      const removed = await succeeds(
        page.waitFor(
          `document.querySelector(${js(`${LOCATION_POPUP} [aria-label$=${js(`worktree ${folder}`)}]`)}) === null`,
          10_000,
        ),
      );
      check("Confirmed remove deletes the clean worktree", removed && !NodeFS.existsSync(clean), {
        removed,
        exists: NodeFS.existsSync(clean),
      });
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
