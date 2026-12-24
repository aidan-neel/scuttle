import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  createAgent,
  createThread,
  getThreadDetail,
  turnsOf,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { getString } from "./json.ts";
import {
  COMPOSER,
  js,
  LOCATION,
  mcpDirective,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const QUEUED = "Also check the footer [silent]";
const STEERED = "Use the other file instead [silent]";
const PAUSES = "⏸".repeat(6);
const PARTIAL_LINK = `I'm going to steer [SCUT-4](scuttle-thread://missing${PAUSES}-thread) next.`;
const TURN_TEXT = `[...document.querySelectorAll("article[data-turn-id]")].map((el) => el.innerText).join("\\n")`;
const LAST_TURN_TEXT = `[...document.querySelectorAll("article[data-turn-id]")].at(-1)?.innerText ?? ""`;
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

    const say = (message: string) => mcpDirective("scuttle_send_to_user", { message });
    await h.apiOk("POST", `/api/threads/${thread}/turns`, {
      prompt: `Dispatch it ${say("On it, picking a designer.")}${say("Started the design worker. I'll be back with the PR.")}`,
    });
    await waitForThread(h, thread, (detail) => turnsOf(detail).length === 3, 15_000);
    await waitForIdle(h, thread, 15_000);
    await page.waitFor(`(${TURN_TEXT}).includes("I'll be back with the PR.")`, 10_000);
    const lastTurn = String(await page.eval(LAST_TURN_TEXT));
    const before = lastTurn.indexOf("On it, picking a designer.");
    const after = lastTurn.indexOf("Started the design worker.");
    check(
      "Bot messages stay in order without a completion timer or the bot's own notes",
      before !== -1 && after > before && !/Worked for|fake-acp model=/.test(lastTurn),
      lastTurn,
    );
    const latestAvatar = await page.eval(`(() => {
      const avatars = document.querySelectorAll("[data-reply-avatar]");
      const latest = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
      return avatars.length === 1 && latest?.contains(avatars[0]);
    })()`);
    check("Only the latest reply carries the bot avatar", latestAvatar === true);
    await ctx.shot("announce-then-report");

    await h.apiOk("POST", `/api/threads/${thread}/turns`, {
      prompt: `Report back ${say("Reading the report.")}[slow:20]`,
    });
    await page.waitFor(`(${TURN_TEXT}).includes("Reading the report.")`, 10_000);
    await waitForThread(h, thread, (detail) => JSON.stringify(detail).includes("tick 1"));
    await page.click(COMPOSER);
    await page.press("Escape");
    const stoppedBot = turnRows(await waitForIdle(h, thread, 15_000));
    await Bun.sleep(800);
    const botText = String(await page.eval(LAST_TURN_TEXT));
    check("Esc stops the turn", stoppedBot.at(-1)?.status === "interrupted", stoppedBot);
    check(
      "A stopped bot keeps the message it sent and never shows its notes",
      botText.includes("Reading the report.") &&
        botText.includes("Stopped after") &&
        !/tick \d|fake-acp model=/.test(botText),
      botText.slice(-200),
    );
    await ctx.shot("stopped-bot");

    await stopInsideLink(ctx);
  },
};

/** A plain thread streams its reply, so it can be cut off inside a link. */
const stopInsideLink = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const thread = await createThread(h, fx, "Say hello");
  await waitForIdle(h, thread);
  await page.goto(ctx.url(`/threads/${thread}`));
  await page.waitForSelector(COMPOSER, 20_000);
  const replyPath = NodePath.join(h.tempRoot, "partial-link.md");
  NodeFS.writeFileSync(replyPath, PARTIAL_LINK);
  await typeInComposer(page, `Report back [stream:${replyPath}]`);
  await page.press("Enter");
  await waitForThread(h, thread, (detail) =>
    String(turnsOf(detail).at(-1)?.assistantMessage).includes("scuttle-thread://missing"),
  );
  await page.waitFor(`(${TURN_TEXT}).includes("I'm going to steer")`, 5_000);
  const streaming = String(await page.eval(TURN_TEXT));
  check(
    "A streaming reply never shows its unfinished link",
    !streaming.includes("[SCUT") && !streaming.includes("scuttle-thread"),
    streaming.slice(-200),
  );
  await ctx.shot("streaming-held-link");

  await page.click(COMPOSER);
  await page.press("Escape");
  await waitForIdle(h, thread, 15_000);
  await Bun.sleep(800);
  const after = String(await page.eval(TURN_TEXT));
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
