import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  createAgent,
  getThreadDetail,
  turnsOf,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { getString } from "./json.ts";
import { COMPOSER, js, LOCATION, type Scenario, typeInComposer } from "./scenarioKit.ts";

const QUEUED = "Also check the footer [silent]";
const STEERED = "Use the other file instead [silent]";
const PAUSES = "⏸".repeat(6);
const PARTIAL_LINK = `I'm going to steer [SCUT-4](scuttle-thread://missing${PAUSES}-thread) next.`;
const TURN_TEXT = `[...document.querySelectorAll("article[data-turn-id]")].map((el) => el.innerText).join("\\n")`;
const STEER_NOW = `document.querySelector('[data-reading-column] button[aria-label="Steer now"]') !== null`;

const turnRows = (detail: Parameters<typeof turnsOf>[0]) =>
  turnsOf(detail).map((turn) => ({
    prompt: getString(turn, "userMessage", "turn"),
    status: getString(turn, "status", "turn"),
  }));

const botMidTurnQueue: Scenario = {
  id: 96,
  name: "Bot turns: Alt+Enter mid-turn queues, and a cut-off link never renders half-written",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const bot = await createAgent(h, fx, "Queue Lead");
    const thread = bot.primaryThreadId;
    await page.goto(ctx.url(`/bots/${bot.agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);
    check(
      "Agent chats leave branch and worktree selection to the agent",
      (await page.eval(`document.querySelector(${js(LOCATION)}) === null`)) === true,
    );

    await typeInComposer(page, "Fix the tab widths [slow:8]");
    await page.press("Enter");
    await waitForRunning(h, thread);
    await typeInComposer(page, QUEUED);
    await page.press("Enter", ["Alt"]);
    await page.waitFor(STEER_NOW, 10_000);
    const midTurn = turnRows(await getThreadDetail(h, thread));
    check(
      "A message queued mid-turn waits in the queue instead of stopping the bot",
      midTurn.length === 1 && midTurn[0]?.status === "running",
      midTurn,
    );
    check(
      "The queued message shows below the sent turn in the transcript",
      (await page.eval(`document.querySelector("[data-queued-bubble]")?.innerText`)) === QUEUED &&
        !String(await page.eval(TURN_TEXT)).includes("Also check the footer"),
    );
    await ctx.shot("queued-mid-turn");

    await waitForThread(h, thread, (detail) => turnsOf(detail).length === 2, 30_000);
    const settled = turnRows(await waitForIdle(h, thread, 30_000));
    check(
      "The first turn finishes, then the queued message runs as the next turn",
      settled.length === 2 &&
        settled[0]?.status === "completed" &&
        settled[1]?.prompt === QUEUED &&
        settled[1]?.status === "completed",
      settled,
    );
    await page.waitFor(`!document.querySelector("[data-queued-bubble]")`, 10_000);
    await ctx.shot("queued-ran");

    const reportPath = NodePath.join(h.tempRoot, "dispatch-report.md");
    NodeFS.writeFileSync(reportPath, "Started the design worker. I'll be back with the PR.");
    await typeInComposer(page, `Dispatch it [tool] [stream:${reportPath}]`);
    await page.press("Enter");
    await waitForThread(h, thread, (detail) => turnsOf(detail).length === 3, 15_000);
    await waitForIdle(h, thread, 15_000);
    await page.waitFor(`(${TURN_TEXT}).includes("I'll be back with the PR.")`, 10_000);
    const lastTurn = String(
      await page.eval(
        `[...document.querySelectorAll("article[data-turn-id]")].at(-1)?.innerText ?? ""`,
      ),
    );
    const before = lastTurn.indexOf("fake-acp model=");
    const afterTool = lastTurn.indexOf("Started the design worker.");
    check(
      "Bot text stays in order without a completion timer",
      before !== -1 && afterTool > before && !lastTurn.includes("Worked for"),
      lastTurn,
    );
    const latestAvatar = await page.eval(`(() => {
      const avatars = document.querySelectorAll("[data-reply-avatar]");
      const latest = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
      return avatars.length === 1 && latest?.contains(avatars[0]);
    })()`);
    check("Only the latest reply carries the bot avatar", latestAvatar === true);
    await ctx.shot("announce-then-report");

    const replyPath = NodePath.join(h.tempRoot, "partial-link.md");
    NodeFS.writeFileSync(replyPath, PARTIAL_LINK);
    await typeInComposer(page, `Report back [stream:${replyPath}]`);
    await page.press("Enter");
    await waitForThread(h, thread, (detail) =>
      String(turnsOf(detail).at(-1)?.assistantMessage).includes("scuttle-thread://missing"),
    );
    await page.waitForSelector("article[data-turn-live] [data-typing-bubble]", 5_000);
    const streaming = String(await page.eval(TURN_TEXT));
    check(
      "A message containing an unfinished link stays behind the typing indicator",
      !streaming.includes("I'm going to steer") &&
        !streaming.includes("[SCUT") &&
        !streaming.includes("scuttle-thread"),
      streaming.slice(-200),
    );
    await ctx.shot("streaming-held-link");

    await page.click(COMPOSER);
    await page.press("Escape");
    const stopped = turnRows(await waitForIdle(h, thread, 15_000));
    await Bun.sleep(800);
    const after = String(await page.eval(TURN_TEXT));
    check("Esc stops the turn", stopped.at(-1)?.status === "interrupted", stopped);
    check(
      "A stopped reply drops the half-written link and keeps the text before it",
      after.includes("I'm going to steer") && !after.includes("[SCUT"),
      after.slice(-200),
    );
    check(
      "The stopped reply is marked as stopped",
      await page.eval(`document.body.innerText.includes("Stopped after")`).then(Boolean),
    );
    await ctx.shot("stopped-clean");
  },
};

const botMidTurnSteer: Scenario = {
  id: 97,
  name: "Bot turns: Enter mid-turn steers the running turn under the default setting",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const bot = await createAgent(h, fx, "Steer Lead");
    const thread = bot.primaryThreadId;
    await page.goto(ctx.url(`/bots/${bot.agentId}`));
    await page.waitForSelector(COMPOSER, 30_000);

    await typeInComposer(page, "Fix the tab widths [slow:20]");
    await page.press("Enter");
    await waitForRunning(h, thread);
    await typeInComposer(page, STEERED);
    await page.hover('button[data-send-state="ready"]');
    await page.waitForSelector("[data-tooltip-popup]", 3_000);
    const hint = await page.text("[data-tooltip-popup]");
    check(
      "The send tooltip explains steering and the queue shortcut",
      hint?.includes("Steer now") === true && hint.includes("Enter to queue"),
      hint,
    );
    await page.press("Enter");
    await waitForThread(h, thread, (detail) => turnsOf(detail).length === 2, 15_000);
    const settled = turnRows(await waitForIdle(h, thread, 30_000));
    check(
      "The running turn stops and the message runs as its own turn",
      settled.length === 2 &&
        settled[0]?.status === "interrupted" &&
        settled[1]?.prompt === STEERED &&
        settled[1]?.status === "completed",
      settled,
    );
    check("Nothing waits in the queue", !(await page.eval(STEER_NOW)));
    await ctx.shot("steered-mid-turn");
  },
};

export const BOT_QUEUE_SCENARIOS: ReadonlyArray<Scenario> = [botMidTurnQueue, botMidTurnSteer];
