import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Page } from "./cdpDriver.ts";
import {
  createAgent,
  createProject,
  createThread,
  waitForIdle,
  waitForRunning,
} from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  checkTouchTarget,
  COMPOSER,
  hitBox,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
} from "./scenarioKit.ts";
import { CLOSE, door, STOP, TOGGLE, workspaceHidden } from "./panelLayoutKit.ts";

const TOOLTIP = "[data-tooltip-popup]";

const tabOnto = async (page: Page, selector: string) => {
  await page.focus(selector);
  await page.press("Tab");
  await page.press("Tab", ["Shift"]);
};

type Panel = "closed" | "launcher" | "changes" | "requests" | "browser" | "design" | "unknown";

const OPEN_PANEL = `(() => {
  const open = [...document.querySelectorAll("aside")].find((el) => !el.inert && ["Side panel", "Preview", "Design canvas"].some((name) => (el.ariaLabel ?? "").startsWith(name)));
  const toggle = document.querySelector(${js(TOGGLE)});
  if (toggle?.getAttribute("aria-pressed") !== "true") return "closed";
  const pressed = document.querySelector('header [aria-label="Side panels"] [aria-pressed="true"]');
  const label = pressed?.getAttribute("aria-label") ?? "";
  if (label.startsWith("Changes")) return "changes";
  if (label.startsWith("Pull request") || /^\\d+ pull requests/.test(label)) return "requests";
  if (label === "Browser") return "browser";
  if (label === "Design") return "design";
  return open === undefined && label === "" && document.querySelector('nav[aria-label]') === null ? "unknown" : "launcher";
})()`;

const expectPanel = async (ctx: ScenarioContext, label: string, panel: Panel) => {
  const reached = await succeeds(ctx.page.waitFor(`${OPEN_PANEL} === ${js(panel)}`, 4_000));
  ctx.check(label, reached, reached ? undefined : await ctx.page.eval(OPEN_PANEL));
  await Bun.sleep(450);
};

const doors: Scenario = {
  id: 38,
  name: "Header doors open, switch, and close panels by mouse, keys, Escape, and toggle",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    const scratch = NodePath.join(fx.repoDir, "doors.txt");
    NodeFS.writeFileSync(scratch, "changed\n");
    const id = await createThread(h, fx, "Doors");
    await waitForIdle(h, id);
    await h.apiOk("POST", "/api/design/files", { name: "Doors board", threadId: id });
    await openThread(ctx, id);
    await page.waitForSelector(door("Design"), 10_000);
    check("Changes door counts the changed file", await page.exists(door("Changes, 1 file")));

    await page.click(TOGGLE);
    await expectPanel(ctx, "Toggle opens the launcher when no panel was used", "launcher");
    check(
      "Launcher keeps quick open for a port or URL",
      await page.exists('[aria-label="Quick open a port or URL"]'),
    );
    await page.click(TOGGLE);
    await expectPanel(ctx, "Toggle closes the launcher", "closed");

    for (const [name, panel] of [
      ["Changes", "changes"],
      ["Pull request", "requests"],
      ["Browser", "browser"],
      ["Design", "design"],
    ] as const) {
      await page.click(door(name));
      await expectPanel(ctx, `${name} door opens its panel`, panel);
      await ctx.shot(`panel-${panel}`);
    }
    await page.press("Escape");
    await expectPanel(ctx, "Escape closes the design panel", "closed");
    await page.click(TOGGLE);
    await expectPanel(ctx, "Toggle reopens the last used panel", "design");

    await page.focus(door("Browser"));
    for (const [key, panel] of [
      ["d", "changes"],
      ["p", "requests"],
      ["b", "browser"],
    ] as const) {
      await page.press(key);
      await expectPanel(ctx, `${key.toUpperCase()} opens its panel`, panel);
    }
    await page.press("Escape");
    await expectPanel(ctx, "Escape closes the browser panel", "closed");
    const toggleFocused = `document.activeElement === document.querySelector(${js(TOGGLE)})`;
    check(
      "Escape inside the panel moves focus to the toggle",
      (await page.eval(toggleFocused)) === true,
    );
    await page.press("d");
    await expectPanel(ctx, "D opens Changes from the toggle", "changes");
    const outside = '[aria-label="Add context"]';
    await tabOnto(page, outside);
    await Bun.sleep(700);
    check("A composer control reached by Tab shows its tooltip", await page.exists(TOOLTIP));
    await page.press("Escape");
    await expectPanel(ctx, "Escape on a tooltip outside the panel only closes it", "changes");
    check("That tooltip is gone", !(await page.exists(TOOLTIP)));
    await page.press("Escape");
    await expectPanel(ctx, "The next Escape closes the panel", "closed");
    await page.press("d");
    await expectPanel(ctx, "D opens Changes again", "changes");
    await page.focus('a[href="/"]');
    await page.hover(door("Changes"));
    await page.waitForSelector(TOOLTIP, 4_000);
    await page.press("Escape");
    await expectPanel(ctx, "Escape under another control's tooltip closes the panel", "closed");
    await page.hover('a[href="/"]');
    await page.press("d");
    await expectPanel(ctx, "D opens Changes once more", "changes");
    await tabOnto(page, door("Changes"));
    await Bun.sleep(700);
    check(
      "The door reached by Tab shows its tooltip",
      await page.exists(`${door("Changes")}[data-popup-open]`),
    );
    await page.press("Escape");
    await expectPanel(ctx, "One Escape closes the panel while a door's tooltip shows", "closed");
    check(
      "Escape outside the panel leaves focus on the door",
      (await page.eval(
        `document.activeElement === document.querySelector(${js(door("Changes"))})`,
      )) === true,
    );
    await page.press("d");
    await expectPanel(ctx, "D opens Changes while every panel is closed", "changes");
    check(
      "A wide panel has no close button or surface menu of its own",
      !(await page.exists('[aria-label="Close panel"], [aria-label^="Switch surface"]')),
    );

    await page.click(COMPOSER);
    await page.type("dpb");
    await page.press("d");
    await expectPanel(ctx, "Typing in the composer opens nothing", "changes");

    await page.click('textarea[aria-label="Commit message"]');
    await page.type("test: commit from the door");
    const commit = await page.pick("button", { text: "Commit 1" });
    if (commit !== null) await page.click(commit);
    const committed = await succeeds(
      page.waitFor(`document.querySelector(${js(door("Changes, "))}) === null`, 8_000),
    );
    check("Committing in the panel clears the door's count", committed);
    await ctx.shot("committed");
  },
};

const narrowDoors: Scenario = {
  id: 39,
  name: "Narrow headers keep every door; Stop and the 44px toggle stay reachable",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    const { primaryThreadId, agentId } = await createAgent(h, fx, "Narrow Agent");
    await h.apiOk("POST", "/api/design/files", { name: "Board", threadId: primaryThreadId });
    const id = await createThread(h, fx, "Narrow run [slow:90]");
    await h.apiOk("POST", "/api/design/files", { name: "Board", threadId: id });
    await waitForRunning(h, id);

    const measure = `(() => {
      const header = document.querySelector("header:has([role=tablist])");
      const buttons = [...header.querySelectorAll('[aria-label="Side panels"] button, [aria-label$=" options"]'), document.querySelector(${js(TOGGLE)})];
      const boxes = buttons.map((el) => el.getBoundingClientRect());
      const tabs = header.querySelector('[role="tablist"]').getBoundingClientRect();
      const active = header.querySelector('[role="tab"][aria-selected="true"]').getBoundingClientRect();
      return {
        labels: buttons.map((el) => el.getAttribute("aria-label")),
        inside: boxes.every((box) => box.width > 0 && box.right <= innerWidth && box.left >= 0),
        left: Math.min(...boxes.map((box) => box.left)),
        width: boxes[boxes.length - 1].right - Math.min(...boxes.map((box) => box.left)),
        overflow: document.documentElement.scrollWidth - innerWidth,
        tabs: tabs.width,
        activeTabShown: Math.min(active.right, tabs.right) - Math.max(active.left, tabs.left),
      };
    })()`;

    for (const [path, doorCount] of [
      [`/threads/${id}`, 5],
      [`/bots/${agentId}`, 6],
    ] as const) {
      await page.resize(1440, 900);
      await page.goto(ctx.url(path));
      await page.waitForSelector(door("Design"), 20_000);
      for (const width of [1440, 1024, 768, 390]) {
        await page.resize(width, 844);
        await Bun.sleep(500);
        const header = asRecord(await page.eval(measure), "header");
        const labels = Array.isArray(header.labels) ? header.labels : [];
        check(
          `${path.split("/")[1]} at ${width}: ${doorCount} controls, all on screen`,
          labels.length === doorCount && header.inside === true && Number(header.overflow) <= 0,
          header,
        );
        check(
          `${path.split("/")[1]} at ${width}: the active tab stays in view`,
          Number(header.activeTabShown) >= 60,
          header.activeTabShown,
        );
        await ctx.shot(`${path.split("/")[1]}-${width}`);
      }
    }

    await page.goto(ctx.url(`/threads/${id}`));
    await page.waitForSelector(STOP, 20_000);
    for (const name of ["Changes", "Pull request", "Browser", "Design"]) {
      await page.click(door(name));
      await Bun.sleep(700);
      if (name !== "Browser") await ctx.shot(`open-${name.toLowerCase().replace(" ", "-")}`);
      await page.click(CLOSE);
      await expectPanel(ctx, `At 390 one tap on Close closes ${name}`, "closed");
      const box = asRecord(await page.eval(hitBox(STOP)), "stop");
      check(`At 390 that brings Stop back after ${name}`, Number(box.width) >= 28, box);
    }
    await page.click(TOGGLE);
    await expectPanel(ctx, "The toggle reopens the last panel at 390", "design");
    await checkTouchTarget(ctx, "At 390 the panel toggle is a 44px touch target", TOGGLE);
    await page.click(TOGGLE);
    await expectPanel(ctx, "The toggle closes the panel at 390", "closed");
    for (const [width, height, layout] of [
      [390, 1100, "stacked"],
      [1440, 844, "wide"],
    ] as const) {
      await page.resize(width, height);
      await Bun.sleep(400);
      await page.click(door("Changes"));
      await expectPanel(ctx, `Changes opens when ${layout}`, "changes");
      const box = asRecord(await page.eval(hitBox(STOP)), "stop");
      check(`Stop is clickable while a ${layout} panel is open`, Number(box.width) >= 28, box);
      await ctx.shot(`stop-${layout}`);
      await page.click(TOGGLE);
      await expectPanel(ctx, `The toggle closes the ${layout} panel`, "closed");
    }

    await page.eval(
      `document.querySelector('[style*="--desktop-controls-inset"]').style.setProperty("--desktop-controls-inset", "146px")`,
    );
    await page.resize(768, 844);
    await Bun.sleep(400);
    const desktop = asRecord(await page.eval(measure), "header");
    const right = Number(desktop.left) + Number(desktop.width);
    check("Doors stay clear of 146px of desktop window controls", right <= 768 - 146, desktop);
    await ctx.shot("desktop-controls");
    await page.resize(390, 844);
    await page.click(door("Changes"));
    await expectPanel(ctx, "Changes opens at 390 again", "changes");
    await page.click(CLOSE);
    await expectPanel(ctx, "Close closes it", "closed");
    await page.click(STOP);
    await waitForIdle(h, id);
    check("The Stop that Close brought back stops the run", true);
  },
};

const noRepoDoors: Scenario = {
  id: 40,
  name: "Outside a Git repository the two Git doors are disabled",
  run: async (ctx) => {
    if (await workspaceHidden(ctx)) return;
    const { h, fx, page, check } = ctx;
    const dir = NodePath.join(h.tempRoot, "plain-folder");
    NodeFS.mkdirSync(dir, { recursive: true });
    const projectId = await createProject(h, dir);
    const id = await createThread(h, { ...fx, projectId }, "No repo");
    await waitForIdle(h, id);
    await openThread(ctx, id);
    const disabled = (name: string) =>
      `document.querySelector(${js(door(name))})?.getAttribute("aria-disabled") === "true"`;
    const both = await succeeds(
      page.waitFor(`${disabled("Changes")} && ${disabled("Pull request")}`, 8_000),
    );
    check("Changes and Pull request are disabled", both);
    await page.press("d");
    await page.click(door("Changes"));
    await expectPanel(ctx, "Neither D nor a click opens a disabled door", "closed");
    await page.focus(door("Changes"));
    await Bun.sleep(900);
    await ctx.shot("disabled-tooltip");
    await page.click(door("Browser"));
    await expectPanel(ctx, "Browser still opens", "browser");
  },
};

export const PANEL_SCENARIOS: ReadonlyArray<Scenario> = [doors, narrowDoors, noRepoDoors];
