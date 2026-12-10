import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createThread, threadStatus, turnsOf, waitForIdle, waitForThread } from "./fixtures.ts";
import { REPO_ROOT } from "./harness.ts";
import { asRecord, type JsonRecord } from "./json.ts";
import { COMPOSER, js, mcpDirective, openThread, type ScenarioContext } from "./scenarioKit.ts";

export const TOGGLE = 'header [aria-label="Show workspace"], header [aria-label="Hide workspace"]';
export const STOP = '[aria-label="Stop running turn"]';
export const PANEL = "[data-side-pane] aside:not([inert])";
export const CLOSE = `${PANEL} [aria-label="Close panel"]`;
export const QUESTION = '[aria-label="Question from the agent"]';
export const CARD = "[data-approval-id]";
export const COMMIT = 'textarea[aria-label="Commit message"]';
export const door = (name: string) =>
  `[data-side-pane] nav[aria-label="Workspace"] button[aria-label^=${js(name)}]`;

const PANELS_SOURCE = "apps/web/src/components/thread/ThreadPanels.tsx";

const workspacePaneEnabled = () => {
  const source = NodeFS.readFileSync(NodePath.join(REPO_ROOT, PANELS_SOURCE), "utf8");
  const flag = /export const THREAD_RIGHT_SIDEBAR_ENABLED = (true|false);/.exec(source);
  if (flag === null) {
    throw new Error(
      `${PANELS_SOURCE} no longer declares THREAD_RIGHT_SIDEBAR_ENABLED; update workspaceHidden in panelLayoutKit.ts.`,
    );
  }

  return flag[1] === "true";
};

/**
 * While the thread workspace pane is switched off (#283), checks that a thread shows no trace of
 * it and returns true so the scenario stops there. The rest of the scenario needs the pane.
 */
export const workspaceHidden = async (ctx: ScenarioContext) => {
  if (workspacePaneEnabled()) return false;

  const id = await createThread(ctx.h, ctx.fx, "Workspace pane hidden");
  await waitForIdle(ctx.h, id);
  await openThread(ctx, id);
  const traces = await ctx.page.count(`${TOGGLE}, [data-side-pane]`);
  ctx.check("The hidden workspace pane leaves no toggle or pane", traces === 0, traces);
  ctx.note(
    `THREAD_RIGHT_SIDEBAR_ENABLED is false in ${PANELS_SOURCE}, so the pane checks are skipped`,
  );

  return true;
};

/** The panel's usable height once it does not own the whole thread area. */
export const MIN_PANEL_PX = 280;

export const addChangedFiles = (repoDir: string, count: number) => {
  for (let i = 0; i < count; i += 1) {
    NodeFS.writeFileSync(NodePath.join(repoDir, `layout-${i}.txt`), `${i}\n`);
  }
};

export const QUESTION_PROMPT = `Ask ${mcpDirective("scuttle_ask_user", {
  questions: [
    {
      question: "Which port should the server use?",
      options: ["4000", "5000", "6000"].map((label) => ({ label, description: `Port ${label}` })),
    },
  ],
})}`;

export const askQuestion = async (ctx: ScenarioContext, title: string) => {
  const id = await createThread(ctx.h, ctx.fx, `${title} ${QUESTION_PROMPT}`);
  await waitForThread(ctx.h, id, (detail) => threadStatus(detail) === "needs-input");
  return id;
};

export const queueMessages = async (ctx: ScenarioContext, threadId: string, count: number) => {
  for (let i = 0; i < count; i += 1) {
    await ctx.h.apiOk("POST", `/api/threads/${threadId}/turns`, {
      prompt: `Queued message number ${i + 1} that waits for the current run`,
      mode: "queue",
    });
  }
};

/** Empties the queue and stops the run, so nothing runs after the scenario. */
export const settle = async (ctx: ScenarioContext, threadId: string) => {
  const { h } = ctx;
  const detail = asRecord(await h.apiOk("GET", `/api/threads/${threadId}`), "detail");
  const queued = Array.isArray(detail.queuedTurns) ? detail.queuedTurns : [];
  for (const item of queued) {
    await h.api("DELETE", `/api/threads/${threadId}/queue/${String(asRecord(item, "q").id)}`);
  }
  for (const turn of turnsOf(detail)) {
    const approvals = Array.isArray(turn.approvals) ? turn.approvals : [];
    for (const approval of approvals.map((a) => asRecord(a, "approval"))) {
      if (approval.status !== "pending") continue;
      await h.api("POST", `/api/threads/${threadId}/approvals/${String(approval.id)}`, {
        dismissed: true,
        optionId: "reject",
      });
    }
  }
  await h.api("POST", `/api/threads/${threadId}/interrupt`);
};

export const pickDoor = async (ctx: ScenarioContext, name: string) => {
  await ctx.page.click(door(name));
  await ctx.page.waitForSelector(PANEL, 5_000);
  await Bun.sleep(800);
};

export const boxesOf = async (ctx: ScenarioContext): Promise<JsonRecord> =>
  asRecord(
    await ctx.page.eval(`(() => {
      const box = (el) => { const r = el?.getBoundingClientRect(); return r ? { top: r.top, left: r.left, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null; };
      const pane = document.querySelector("[data-side-pane]");
      const thread = pane.parentElement.querySelector(":scope > section");
      return { area: box(pane.parentElement), panel: box(document.querySelector(${js(PANEL)})), thread: box(thread), inert: thread.inert };
    })()`),
    "boxes",
  );

/** Points on a grid over the thread area where the topmost element is not the one that owns that spot. */
export const spills = (ctx: ScenarioContext): Promise<unknown> =>
  ctx.page.eval(`(() => {
    const panel = document.querySelector(${js(PANEL)});
    const area = document.querySelector("[data-side-pane]").parentElement.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const bad = [];
    for (let y = area.top + 3; y < area.bottom; y += 9) {
      for (let x = area.left + 5; x < area.right; x += 23) {
        const hit = document.elementFromPoint(x, y);
        if (hit === null) continue;
        const inPanelBox = x > box.left && x < box.right && y > box.top && y < box.bottom;
        if (panel.contains(hit) !== inPanelBox) bad.push([Math.round(x), Math.round(y), hit.tagName]);
      }
    }
    return bad.slice(0, 4);
  })()`);

export const checkClean = async (ctx: ScenarioContext, label: string) => {
  const bad = await spills(ctx);
  ctx.check(
    `${label}: every click lands on what is drawn there`,
    Array.isArray(bad) && bad.length === 0,
    bad,
  );
  const overflow = await ctx.page.eval("document.documentElement.scrollWidth - innerWidth");
  ctx.check(`${label}: no sideways scroll`, Number(overflow) <= 0, overflow);
};

export const near = (a: unknown, b: unknown) => Math.abs(Number(a) - Number(b)) <= 1;

export const sameBox = (a: JsonRecord, b: JsonRecord) =>
  ["top", "left", "right", "bottom"].every((edge) => near(a[edge], b[edge]));

export const checkCovers = async (ctx: ScenarioContext, label: string) => {
  const boxes = await boxesOf(ctx);
  const area = asRecord(boxes.area, "area");
  const panel = asRecord(boxes.panel, "panel");
  ctx.check(`${label}: the panel fills the whole thread area`, sameBox(area, panel), boxes);
  ctx.check(`${label}: the covered thread is inert`, boxes.inert === true);
  await checkClean(ctx, label);
};

/** Sizes the window so the thread area has exactly this size. */
export const resizeArea = async (ctx: ScenarioContext, width: number, height: number) => {
  const { page } = ctx;
  let [windowWidth, windowHeight] = [width, height + 44];
  for (let i = 0; i < 4; i += 1) {
    await page.resize(windowWidth, windowHeight);
    await Bun.sleep(500);
    const area = asRecord((await boxesOf(ctx)).area, "area");
    windowWidth += width - Number(area.width);
    windowHeight += height - Number(area.height);
    if (near(area.width, width) && near(area.height, height)) return;
  }
};

export const typeDraft = async (ctx: ScenarioContext, lines: number) => {
  await ctx.page.click(COMPOSER);
  for (let i = 0; i < lines; i += 1) {
    await ctx.page.type(`Draft line ${i + 1}`);
    await ctx.page.press("Enter", ["Shift"]);
  }
  await Bun.sleep(400);
};

export const tabStopsInThread = async (ctx: ScenarioContext, presses: number): Promise<unknown> => {
  let inThread = 0;
  for (let i = 0; i < presses; i += 1) {
    await ctx.page.press("Tab");
    const hit = await ctx.page.eval(
      `document.querySelector("[data-side-pane]").parentElement.querySelector(":scope > section").contains(document.activeElement)`,
    );
    if (hit === true) inThread += 1;
  }
  return inThread;
};

export const statusCount = (ctx: ScenarioContext) =>
  ctx.page.eval(
    `[...document.querySelectorAll('[role="status"]')].filter((el) => el.textContent.trim() === "Input needed").length`,
  );
