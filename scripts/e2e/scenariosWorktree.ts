import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "./cdpDriver.ts";
import {
  createThread,
  type Fixture,
  getThreadDetail,
  gitWorktrees,
  threadOf,
  waitForIdle,
  waitForThread,
} from "./fixtures.ts";
import type { Harness } from "./harness.ts";
import { type JsonRecord, optString } from "./json.ts";
import { COMPOSER, js, openThread, type Scenario, typeInComposer } from "./scenarioKit.ts";
import { WORKTREE_SETTINGS_SCENARIOS } from "./scenariosWorktreeSettings.ts";

const realPath = (path: string) => NodeFS.realpathSync(path);

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Bun.spawnSync(["git", "-c", "user.name=E2E", "-c", "user.email=e2e@scuttle.invalid", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

export const addWorktree = (fx: Fixture, h: Harness, branch: string): string => {
  const path = NodePath.join(h.tempRoot, "extra-worktrees", branch.replace(/\//g, "-"));
  const result = git(fx.repoDir, ["worktree", "add", "-q", "-b", branch, path]);
  if (result.exitCode !== 0) throw new Error(`git worktree add failed: ${result.stderr}`);
  return path;
};

const ariaLabel = async (page: Page, selector: string): Promise<string> => {
  const value = await page.eval(
    `document.querySelector(${js(selector)})?.getAttribute("aria-label") ?? ""`,
  );
  return typeof value === "string" ? value : "";
};

const menuTexts = async (page: Page): Promise<ReadonlyArray<string>> => {
  const value = await page.eval(
    `[...document.querySelectorAll('[role="menuitemradio"]')].map((el) => el.textContent.trim())`,
  );
  return Array.isArray(value) ? value.map(String) : [];
};

const choose = async (page: Page, trigger: string, option: string) => {
  await page.click(trigger);
  await page.waitForSelector('[role="menuitemradio"]', 5_000);
  const item = await page.pick('[role="menuitemradio"]', { text: option, exact: true });
  if (item === null) throw new Error(`Menu option "${option}" not found`);
  await page.click(item);
  await page.waitForGone('[role="menuitemradio"]', 5_000);
};

const CHECKOUT = '[aria-label^="Checkout:"]';
const LOCATION = '[aria-label^="Location:"]';
const LOCATION_POPUP = '[aria-label="Thread location"]';

const newThreadCheckout: Scenario = {
  id: 16,
  name: "New-thread checkout mode selector and creating a thread in a new worktree",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const existing = addWorktree(fx, h, "e2e-existing-16");
    await page.goto(ctx.url("/"));
    await page.waitForSelector(CHECKOUT, 20_000);
    await page.eval(
      `localStorage.setItem("scuttle.defaultModelSelection.v1", ${js(JSON.stringify(fx.model))})`,
    );
    await page.goto(ctx.url("/"));
    await page.waitForSelector(CHECKOUT, 20_000);
    check(
      "Git project defaults to New worktree",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: New worktree",
      await ariaLabel(page, CHECKOUT),
    );
    check(
      'New worktree shows "from <branch>" base picker',
      await page.exists('[aria-label^="Branch:"]'),
    );
    await page.click(CHECKOUT);
    await page.waitForSelector('[role="menuitemradio"]', 5_000);
    const modes = await menuTexts(page);
    check(
      "Checkout menu lists New worktree, Existing worktree, Local checkout",
      modes.join("|") === "New worktree|Existing worktree|Local checkout",
      modes,
    );
    await ctx.shot("checkout-menu");
    await page.press("Escape");
    await page.waitForGone('[role="menuitemradio"]', 5_000);

    await choose(page, CHECKOUT, "Existing worktree");
    const worktreePicker = '[aria-label^="Worktree:"]';
    const listed = await page
      .waitForSelector(worktreePicker, 8_000)
      .then(() => true)
      .catch(() => false);
    check("Existing worktree mode shows a worktree picker", listed);
    if (listed) {
      await page.click(worktreePicker);
      await page.waitForSelector('[role="menuitemradio"]', 5_000);
      const options = await menuTexts(page);
      check(
        "Worktree picker lists the existing linked worktree (not the main checkout)",
        options.includes("e2e-existing-16") && !options.includes("main"),
        options,
      );
      await page.press("Escape");
      await page.waitForGone('[role="menuitemradio"]', 5_000);
    }
    await choose(page, CHECKOUT, "Local checkout");
    check(
      "Local checkout can be selected",
      (await ariaLabel(page, CHECKOUT)) === "Checkout: Local checkout",
    );
    await choose(page, CHECKOUT, "New worktree");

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
    const chip = await page
      .waitFor(
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label")?.startsWith("Location: Worktree")`,
        8_000,
      )
      .then(() => true)
      .catch(() => false);
    check("Thread location chip shows Worktree", chip, await ariaLabel(page, LOCATION));
    await ctx.shot("new-worktree-thread");
  },
};

const openLocation = async (page: Page) => {
  await page.waitForGone(LOCATION_POPUP, 10_000);
  await page.click(LOCATION);
  await page.waitForSelector(LOCATION_POPUP, 5_000);
  await Bun.sleep(250);
};

const clickPopupButton = async (page: Page, text: string, timeoutMs = 8_000) => {
  await page.waitFor(
    `[...document.querySelectorAll(${js(`${LOCATION_POPUP} button`)})].some((b) => b.textContent.includes(${js(text)}) && !b.disabled)`,
    timeoutMs,
  );
  const button = await page.pick(`${LOCATION_POPUP} button`, { text });
  if (button === null) throw new Error(`Popup button "${text}" not found`);
  await page.click(button);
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
      check("Location chip shows Local", (await ariaLabel(page, LOCATION)) === "Location: Local");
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

      await clickPopupButton(page, "Move to new worktree");
      await page.waitForSelector(`${LOCATION_POPUP} input`, 5_000);
      await page.focus(`${LOCATION_POPUP} input`);
      await page.type("e2e/handoff-17");
      const origin = `${LOCATION_POPUP} [aria-label="Start from origin"]`;
      const originOn = await page.eval(
        `document.querySelector(${js(origin)})?.getAttribute("aria-checked") === "true"`,
      );
      if (originOn === true) await page.click(origin);
      await clickPopupButton(page, "Create and move");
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
      const chip = await page
        .waitFor(
          `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label") === "Location: Worktree · e2e/handoff-17"`,
          8_000,
        )
        .then(() => true)
        .catch(() => false);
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
        `document.querySelector(${js(LOCATION)})?.getAttribute("aria-label") === "Location: Local"`,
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
        const gone = await page
          .waitFor(
            `!(document.querySelector(${js(LOCATION_POPUP)})?.innerText.includes("e2e-clean-17"))`,
            10_000,
          )
          .then(() => true)
          .catch(() => false);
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
