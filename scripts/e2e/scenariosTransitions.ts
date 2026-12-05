import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, getThreadDetail, threadOf, waitForIdle, waitForRunning } from "./fixtures.ts";
import { getString } from "./json.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import {
  COMPOSER,
  js,
  mcpDirective,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import { type CrewSeed, delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";
import { beginTransition, endTransition, installTransitionProbe } from "./transitionProbe.ts";

const STOP = 'form button[aria-label="Stop running turn"]';
const SEND_STATE = (state: string) => `form [data-send-state=${js(state)}]`;
const PERMISSION = "[data-permission-card]";
const QUESTION = '[aria-label="Question from the agent"]';
const RECEIPT = '[aria-label="Answered question"]';
const PILL = 'article span[title^="Checkpoint #"]';
const ASK = "[data-bot-tail] [data-crew-ask]";
const WORKERS_LINE = "[data-bot-tail] [data-crew-workers]";
const HANDOFF_TOGGLE = "[data-crew-handoff] button[aria-expanded]";
const ROSTER_ROW = "[data-crew-handoff] li";
const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const RAIL = "[data-crew-rail]";
const SHOWN_DETAILS = 6;

const option = (label: string, description: string) => ({ label, description });

const LEAD_QUESTIONS = `Retry policy ${mcpDirective("scuttle_ask_user", {
  questions: [
    {
      header: "Scope",
      question: "Which sync should the retry policy cover?",
      options: [
        option("Thread sync only", "Leaves issue sync on today's policy."),
        option("Everything", "One policy for threads, issues and settings."),
      ],
    },
    {
      header: "Retry cap",
      question: "How long should a failed sync keep retrying?",
      options: [option("30 seconds", "Fails fast."), option("2 minutes", "Rides out a blip.")],
    },
  ],
})}`;

const WORKER_QUESTION = `Pick a fixture ${mcpDirective("scuttle_ask_user", {
  questions: [
    {
      header: "Fixture",
      question: "Which fixture should the bench keep?",
      options: [
        option("The 40 MB one", "Matches production."),
        option("A trimmed one", "Runs faster."),
      ],
    },
  ],
})}`;

const until = (ctx: ScenarioContext, expression: string, timeoutMs = 15_000) =>
  ctx.page.waitFor(expression, timeoutMs);

const textOf = (selector: string) =>
  `[...document.querySelectorAll(${js(selector)})].map((el) => el.textContent).join(" ")`;

const clickButton = async (ctx: ScenarioContext, scope: string, text: string) => {
  await until(
    ctx,
    `[...document.querySelectorAll(${js(`${scope} button`)})].some((b) => b.textContent.trim() === ${js(text)} && !b.disabled)`,
  );
  const button = await ctx.page.pick(`${scope} button`, { text, exact: true });
  if (button === null) throw new Error(`No "${text}" button in ${scope}`);
  await ctx.page.click(button);
};

interface Matrix extends ScenarioContext {
  readonly failures: Array<string>;
}

const firstFew = (items: ReadonlyArray<string>) => items.slice(0, SHOWN_DETAILS);

/**
 * Samples one live change per frame and names each check after it. A driver error fails the
 * transition's own check and the matrix moves on to the next one.
 */
const transition = async (
  ctx: Matrix,
  name: string,
  trigger: () => Promise<unknown>,
): Promise<void> => {
  const { page, check, failures } = ctx;
  await beginTransition(page);
  let error: string | null = null;
  try {
    await trigger();
  } catch (cause) {
    error = cause instanceof Error ? (cause.message.split("\n")[0] ?? "") : String(cause);
  }
  const report = await endTransition(page);
  ctx.note(`TRANSITION ${name} ${JSON.stringify(report)}`);
  if (!check(`${name}: the change ran`, error === null, error ?? undefined)) {
    failures.push(`${name}: did not run (${error})`);
    return;
  }
  const results = [
    ["nothing pops in or out at full opacity", report.pops],
    ["words never swap in one frame", report.swaps],
    ["nothing moves or resizes faster than 40px per 16.7ms", report.fast],
    ["nothing blinks out and back within 600ms", report.blinks],
  ] as const;
  for (const [label, found] of results) {
    check(`${name}: ${label}`, found.length === 0, firstFew(found));
    if (found.length > 0) failures.push(`${name} | ${label} | worst: ${found[0]}`);
  }
};

const CALIBRATE = (good: boolean) => `(() => {
  const column = document.querySelector(${js(`${TRANSCRIPT_SCROLLER} > .max-w-composer`)});
  const holder = document.createElement("div");
  holder.style.cssText = "position: relative; height: 0;";
  const el = document.createElement("div");
  el.dataset.txCalibrate = "";
  el.textContent = "Calibration words";
  el.style.cssText = "position: absolute; left: 0; top: -220px; width: 300px; height: 40px; background: gray;";
  if (${good}) el.style.opacity = "0";
  holder.append(el);
  column.append(holder);
  const at = (ms, step) => setTimeout(step, ms);
  if (${good}) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = "opacity 200ms ease-out, transform 400ms ease-out";
      el.style.opacity = "1";
    }));
    at(600, () => { el.style.transform = "translateY(120px)"; });
    at(1300, () => { el.style.opacity = "0"; });
    at(1650, () => holder.remove());
  } else {
    at(300, () => { el.textContent = "Other text entirely"; });
    at(600, () => { el.style.transform = "translateY(120px)"; });
    at(900, () => { el.style.opacity = "0"; });
    at(1000, () => { el.style.opacity = "1"; });
    at(1400, () => holder.remove());
  }
})()`;

const calibrate = async (ctx: ScenarioContext) => {
  const run = async (good: boolean) => {
    await beginTransition(ctx.page);
    await ctx.page.eval(CALIBRATE(good));
    await Bun.sleep(2_000);
    const report = await endTransition(ctx.page);
    ctx.note(`CALIBRATION ${good ? "animated" : "hard"} ${JSON.stringify(report)}`);
    const mine = (items: ReadonlyArray<string>) =>
      items.filter((item) => item.startsWith("calibration"));
    return {
      pops: mine(report.pops),
      swaps: mine(report.swaps),
      fast: mine(report.fast),
      blinks: mine(report.blinks),
    };
  };
  const hard = await run(false);
  ctx.check(
    "Probe calibration: a hard pop in, pop out, text swap, snap and blink are all flagged",
    hard.pops.some((p) => p.includes("popped in")) &&
      hard.pops.some((p) => p.includes("popped out")) &&
      hard.swaps.length > 0 &&
      hard.fast.some((f) => f.startsWith("calibration y")) &&
      hard.blinks.length > 0,
    hard,
  );
  const soft = await run(true);
  ctx.check(
    "Probe calibration: the same changes animated over 200-400ms pass",
    Object.values(soft).every((items) => items.length === 0),
    soft,
  );
};

const openBot = async (ctx: ScenarioContext, agentId: string) => {
  await ctx.page.resize(1440, 900);
  await ctx.page.goto(ctx.url(`/bots/${agentId}`));
  await ctx.page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(1_200);
  await installTransitionProbe(ctx.page);
};

const leadOwnTransitions = async (ctx: Matrix) => {
  const { h, fx, page } = ctx;
  const lead = await createAgent(h, fx, "Matrix Lead");
  const threadId = lead.primaryThreadId;
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "Say hello" });
  await waitForIdle(h, threadId);
  await openBot(ctx, lead.agentId);
  await calibrate(ctx);

  await typeInComposer(page, "Plan the release [slow:6]");
  await transition(ctx, "Prompt sent: the turn lands and Send morphs to Stop", async () => {
    await page.press("Enter");
    await page.waitForSelector(STOP, 10_000);
    await Bun.sleep(1_000);
  });
  await transition(ctx, "Typing during a run morphs Stop to Send and back", async () => {
    await typeInComposer(page, "x");
    await page.waitForSelector(SEND_STATE("ready"), 5_000);
    await page.press("Backspace");
    await page.waitForSelector(STOP, 5_000);
    await Bun.sleep(600);
  });
  await transition(
    ctx,
    "The turn finishes: the reply settles and Stop morphs to Send",
    async () => {
      await waitForIdle(h, threadId);
      await page.waitForSelector(SEND_STATE("empty"), 10_000);
      await Bun.sleep(1_000);
    },
  );

  const cwd = getString(threadOf(await getThreadDetail(h, threadId)), "cwd", "thread");
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "Write the notes [slow:4]" });
  await waitForRunning(h, threadId);
  await Bun.sleep(1_500);
  NodeFS.writeFileSync(NodePath.join(cwd, "matrix-notes.md"), "# Notes\n\nOne\nTwo\n");
  await transition(ctx, "A turn with file changes ends and its checkpoint pill opens", async () => {
    await waitForIdle(h, threadId);
    await page.waitForSelector(PILL, 10_000);
    await Bun.sleep(800);
  });

  await h.apiOk("PATCH", `/api/threads/${threadId}`, { runtimeMode: "approval-required" });
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, {
    prompt: "Run the tests [slow:2] [permission]",
  });
  await waitForRunning(h, threadId);
  await Bun.sleep(1_000);
  await transition(ctx, "The Lead's permission card appears in an open turn", async () => {
    await page.waitForSelector(PERMISSION, 15_000);
    await Bun.sleep(1_200);
  });
  await transition(ctx, "The Lead's permission card resolves", async () => {
    await clickButton(ctx, PERMISSION, "Allow once");
    await page.waitForGone(PERMISSION, 10_000);
    await waitForIdle(h, threadId);
    await Bun.sleep(1_000);
  });
  await h.apiOk("PATCH", `/api/threads/${threadId}`, { runtimeMode: "full-access" });

  await transition(ctx, "A question from the Lead takes over the composer", async () => {
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: LEAD_QUESTIONS });
    await page.waitForSelector(QUESTION, 15_000);
    await Bun.sleep(1_000);
  });
  await transition(ctx, "The question steps to the next question", async () => {
    await page.press("1");
    await until(ctx, `document.querySelector(${js(QUESTION)})?.innerText.includes("2 of 2")`);
    await Bun.sleep(700);
  });
  await page.press("1");
  await Bun.sleep(300);
  await transition(
    ctx,
    "The answer submits: the composer returns and the receipt lands",
    async () => {
      await page.press("Enter");
      await page.waitForGone(QUESTION, 10_000);
      await page.waitForSelector(RECEIPT, 10_000);
      await waitForIdle(h, threadId);
      await Bun.sleep(1_000);
    },
  );
};

const askForPermission = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
    runtimeMode: "approval-required",
  });
  await ctx.h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
    message: "Run the tests before the push [permission]",
  });
};

const workerLink = (seed: CrewSeed) => `[data-waiting-worker=${js(seed.childThreadId)}]`;

const crewTransitions = async (ctx: Matrix) => {
  const { h, fx, page } = ctx;
  const lead = await createAgent(h, fx, "Crew Matrix Lead");
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Plan the crew" });
  await waitForIdle(h, lead.primaryThreadId);
  await openBot(ctx, lead.agentId);
  const settleLead = () => waitForIdle(h, lead.primaryThreadId, 60_000);

  const seeds = new Map<string, CrewSeed>();
  const seed = (key: string) => {
    const found = seeds.get(key);
    if (found === undefined) throw new Error(`The ${key} worker never started`);
    return found;
  };
  await transition(
    ctx,
    "A worker joins: handoff, Lead waiting row and workers line arrive",
    async () => {
      const watcher = await delegateFromCaptain(
        ctx,
        lead,
        "Watch the cache",
        "Watch it [slow:150]",
      );
      seeds.set("watcher", watcher);
      await page.waitForSelector(workerLink(watcher), 15_000);
      await page.waitForSelector(WORKERS_LINE, 15_000);
      await Bun.sleep(1_200);
    },
  );
  await transition(ctx, "The handoff roster opens", async () => {
    await page.click(HANDOFF_TOGGLE);
    await page.waitForSelector(ROSTER_ROW, 5_000);
    await Bun.sleep(700);
  });
  await transition(
    ctx,
    "A second worker joins the open roster, the handoff label and the waiting line",
    async () => {
      const bench = await delegateFromCaptain(ctx, lead, "Rerun the bench", "Rerun it [slow:150]");
      seeds.set("bench", bench);
      await until(ctx, `document.querySelectorAll(${js(ROSTER_ROW)}).length >= 2`);
      await until(ctx, `${textOf("[data-crew-handoff] > button")}.includes("2 workers")`);
      await page.waitForSelector(workerLink(bench), 15_000);
      await Bun.sleep(1_200);
    },
  );
  await transition(ctx, "A third worker joins the roster and the waiting line", async () => {
    const sorter = await delegateFromCaptain(ctx, lead, "Sort bots", "Sort them [slow:3]");
    seeds.set("sorter", sorter);
    await page.waitForSelector(workerLink(sorter), 15_000);
    await Bun.sleep(1_000);
  });
  await transition(
    ctx,
    "A worker finishes and the Lead's wake-up turn lands under the tail",
    async () => {
      await settleCrew(ctx, seed("sorter"));
      await Bun.sleep(1_200);
    },
  );

  await transition(ctx, "A worker asks for approval and the needs-you cue arrives", async () => {
    await askForPermission(ctx, seed("sorter"));
    await page.waitForSelector(ASK, 20_000);
    await until(ctx, `${textOf(WORKERS_LINE)}.includes("needs you")`);
    await Bun.sleep(1_200);
  });
  await transition(ctx, "The worker's approval resolves and the needs-you cue leaves", async () => {
    await clickButton(ctx, ASK, "Allow once");
    await page.waitForGone(ASK, 15_000);
    await until(ctx, `!${textOf(WORKERS_LINE)}.includes("needs you")`);
    await Bun.sleep(1_500);
  });
  await settleLead().catch(() => undefined);

  await transition(ctx, "A worker's question appears in the tail", async () => {
    await delegateFromCaptain(ctx, lead, "Pick a fixture", WORKER_QUESTION);
    await page.waitForSelector(`${ASK} [role="radio"]`, 20_000);
    await Bun.sleep(1_200);
  });
  await transition(ctx, "The worker's question is answered and leaves the tail", async () => {
    await page.click(`${ASK} [role="radio"]`);
    await clickButton(ctx, ASK, "Send answer");
    await page.waitForGone(ASK, 15_000);
    await Bun.sleep(1_500);
  });
  await settleLead().catch(() => undefined);

  await transition(ctx, "A canceled worker leaves the waiting line", async () => {
    const bench = seed("bench");
    await page.waitForSelector(workerLink(bench), 15_000);
    await h.apiOk("POST", `/api/delegations/${bench.delegationId}/cancel`);
    await page.waitForGone(workerLink(bench), 15_000);
    await Bun.sleep(1_500);
  });
  await settleLead().catch(() => undefined);
  await Bun.sleep(600);

  for (const [width, height] of [
    [1440, 900],
    [1280, 800],
  ] as const) {
    await page.resize(width, height);
    await Bun.sleep(600);
    await transition(ctx, `The crew rail opens at ${width}x${height}`, async () => {
      await page.click(SHOW_RAIL);
      await page.waitForSelector(RAIL, 5_000);
      await Bun.sleep(900);
    });
    await ctx.shot(`rail-${width}`);
    await transition(ctx, `The crew rail closes at ${width}x${height}`, async () => {
      await page.click(HIDE_RAIL);
      await page.waitForGone(RAIL, 5_000);
      await Bun.sleep(900);
    });
  }
  const watcher = seeds.get("watcher");
  if (watcher !== undefined) {
    await h.apiOk("POST", `/api/delegations/${watcher.delegationId}/cancel`).catch(() => undefined);
  }
};

const transitionMatrix: Scenario = {
  id: 71,
  name: "Transition matrix: every live change in the bot view moves on purpose",
  run: async (ctx) => {
    const matrix: Matrix = { ...ctx, failures: [] };
    await leadOwnTransitions(matrix);
    await ctx.shot("lead");
    await crewTransitions(matrix);
    await ctx.shot("crew");
    ctx.note(`FAILING ${matrix.failures.length}\n${matrix.failures.join("\n")}`);
  },
};

export const TRANSITION_SCENARIOS: ReadonlyArray<Scenario> = [transitionMatrix];
