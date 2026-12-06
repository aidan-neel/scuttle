import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createAgent, getThreadDetail, threadOf, waitForIdle, waitForRunning } from "./fixtures.ts";
import { getString } from "./json.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { js, mcpDirective, type Scenario, typeInComposer } from "./scenarioKit.ts";
import { type CrewSeed, delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";
import { firstTurnTransitions } from "./scenariosTransitionsFirst.ts";
import { railOverLongReplies } from "./scenariosTransitionsRail.ts";
import {
  clickButton,
  type Matrix,
  openBot,
  restsWithoutBlank,
  textOf,
  transition,
  until,
} from "./transitionMatrix.ts";
import {
  type FrameWatch,
  QUESTION_STEP_OVERLAP,
  READER_LINE_STILL,
  ROSTER_CLOSES_IN_PLACE,
  ROSTER_VERB_GAP,
  startFrameWatch,
  stopFrameWatch,
} from "./transitionProbe.ts";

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

/** Tail changes also hold every row to one move under normal motion, not only under reduced. */
const SETTLES_ONCE = { settlesOnce: true };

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

/** A transition that also holds one per-frame detail through the change. */
const watchedTransition = async (
  ctx: Matrix,
  title: string,
  watch: FrameWatch,
  trigger: () => Promise<unknown>,
  options = { settlesOnce: false },
) => {
  if (ctx.reduced && watch.motionOnly) {
    await transition(ctx, title, trigger, options);
    return;
  }
  await startFrameWatch(ctx.page, watch);
  await transition(ctx, title, trigger, options);
  const report = await stopFrameWatch(ctx.page);
  const name = ctx.reduced ? `Reduced motion · ${title}` : title;
  const detail = report.seen === 0 ? ["never caught the change mid-way"] : report.problems;
  const ok = report.seen > 0 && report.problems.length === 0;
  ctx.check(`${name}: ${watch.label}`, ok, detail);
  if (!ok) ctx.failures.push(`${name} | ${watch.label} | worst: ${detail[0]}`);
};

/**
 * Wheels the transcript up until `selector` is in view, the way a reader reaches a control the
 * blank room under the transcript's end left above the view, so the driver never jumps to it.
 */
const wheelIntoView = async (ctx: Matrix, selector: string) => {
  const above = `(() => {
    const view = document.querySelector(${js(TRANSCRIPT_SCROLLER)})?.getBoundingClientRect();
    const box = document.querySelector(${js(selector)})?.getBoundingClientRect();
    return view !== undefined && box !== undefined && box.top < view.top + 8;
  })()`;
  for (let step = 0; step < 12 && (await ctx.page.eval(above)) === true; step += 1) {
    await ctx.page.scrollBy(TRANSCRIPT_SCROLLER, -120);
    await Bun.sleep(60);
  }
  await Bun.sleep(600);
};

const leadOwnTransitions = async (ctx: Matrix) => {
  const { h, fx, page } = ctx;
  const lead = await createAgent(h, fx, "Matrix Lead");
  const threadId = lead.primaryThreadId;
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "Say hello" });
  await waitForIdle(h, threadId);
  await openBot(ctx, lead.agentId, { calibrate: true });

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
  await restsWithoutBlank(ctx, "The turn finishes");

  const cwd = getString(threadOf(await getThreadDetail(h, threadId)), "cwd", "thread");
  await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: "Write the notes [slow:4]" });
  await waitForRunning(h, threadId);
  await Bun.sleep(1_500);
  NodeFS.writeFileSync(
    NodePath.join(cwd, `matrix-notes${ctx.reduced ? "-reduced" : ""}.md`),
    "# Notes\n\nOne\nTwo\n",
  );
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
  await restsWithoutBlank(ctx, "The Lead's permission card resolves");
  await h.apiOk("PATCH", `/api/threads/${threadId}`, { runtimeMode: "full-access" });

  await transition(ctx, "A question from the Lead takes over the composer", async () => {
    await h.apiOk("POST", `/api/threads/${threadId}/turns`, { prompt: LEAD_QUESTIONS });
    await page.waitForSelector(QUESTION, 15_000);
    await Bun.sleep(1_000);
  });
  await watchedTransition(
    ctx,
    "The question steps to the next question",
    QUESTION_STEP_OVERLAP,
    async () => {
      await page.press("1");
      await until(ctx, `document.querySelector(${js(QUESTION)})?.innerText.includes("2 of 2")`);
      await Bun.sleep(700);
    },
  );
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

const askForPermission = async (ctx: Matrix, seed: CrewSeed) => {
  await ctx.h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
    runtimeMode: "approval-required",
  });
  await ctx.h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
    message: "Run the tests before the push [permission]",
  });
};

const workerLink = (seed: CrewSeed) => `[data-waiting-worker=${js(seed.childThreadId)}]`;

const workersSummary = `(() => {
  const line = document.querySelector(${js(WORKERS_LINE)});
  const clock = line?.querySelector("[data-crew-clock]")?.textContent ?? "";
  return (line?.textContent ?? "").replace(clock, "");
})()`;

const summaryShows = (ctx: Matrix, words: string) =>
  until(ctx, `${workersSummary}.includes(${js(words)})`);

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
      await summaryShows(ctx, "2 workers working");
      await Bun.sleep(1_200);
    },
  );
  await transition(ctx, "A third worker joins the roster and the waiting line", async () => {
    const sorter = await delegateFromCaptain(ctx, lead, "Sort bots", "Sort them [slow:3]");
    seeds.set("sorter", sorter);
    await until(ctx, `document.querySelectorAll(${js(ROSTER_ROW)}).length >= 3`);
    await summaryShows(ctx, "3 workers working");
    await Bun.sleep(1_000);
  });
  await watchedTransition(
    ctx,
    "A worker finishes and the Lead's wake-up turn lands under the tail",
    ROSTER_VERB_GAP,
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

  await transition(
    ctx,
    "A worker's question appears in the tail",
    async () => {
      await delegateFromCaptain(ctx, lead, "Pick a fixture", WORKER_QUESTION);
      await page.waitForSelector(`${ASK} [role="radio"]`, 20_000);
      await Bun.sleep(1_200);
    },
    SETTLES_ONCE,
  );
  await watchedTransition(
    ctx,
    "The worker's question is answered and leaves the tail",
    READER_LINE_STILL,
    async () => {
      await page.click(`${ASK} [role="radio"]`);
      await clickButton(ctx, ASK, "Send answer");
      await page.waitForGone(ASK, 15_000);
      await Bun.sleep(1_500);
    },
    SETTLES_ONCE,
  );
  await settleLead().catch(() => undefined);

  await watchedTransition(
    ctx,
    "A canceled worker leaves the waiting line",
    ROSTER_VERB_GAP,
    async () => {
      const bench = seed("bench");
      const before = await page.eval(workersSummary);
      await h.apiOk("POST", `/api/delegations/${bench.delegationId}/cancel`);
      await until(ctx, `${workersSummary} !== ${js(String(before))}`);
      await Bun.sleep(1_500);
    },
    SETTLES_ONCE,
  );
  await settleLead().catch(() => undefined);
  await Bun.sleep(600);
  await wheelIntoView(ctx, HANDOFF_TOGGLE);
  await watchedTransition(ctx, "The handoff roster closes", ROSTER_CLOSES_IN_PLACE, async () => {
    await page.click(HANDOFF_TOGGLE);
    await page.waitForGone(ROSTER_ROW, 5_000);
    await Bun.sleep(700);
  });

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
    await ctx.shot(`rail-${width}${ctx.reduced ? "-reduced" : ""}`);
    await transition(ctx, `The crew rail closes at ${width}x${height}`, async () => {
      await page.click(HIDE_RAIL);
      await page.waitForGone(RAIL, 5_000);
      await Bun.sleep(900);
    });
  }
  await page.resize(1280, 560);
  await Bun.sleep(600);
  await page.click(SHOW_RAIL);
  await page.waitForSelector(RAIL, 5_000);
  await Bun.sleep(900);
  const band = await page.eval(rosterClearBand);
  ctx.check(
    `${ctx.reduced ? "Reduced motion · " : ""}An overflowing rail roster fades out clear of its bottom edge, so no row shows cut`,
    typeof band === "number" && band >= 8,
    String(band),
  );
  await ctx.shot(`rail-roster-overflow${ctx.reduced ? "-reduced" : ""}`);
  await page.click(HIDE_RAIL);
  await page.waitForGone(RAIL, 5_000);
  await page.resize(1280, 800);
  await Bun.sleep(600);
  const watcher = seeds.get("watcher");
  if (watcher === undefined) return;
  await page.scrollBy(TRANSCRIPT_SCROLLER, 4_000);
  await Bun.sleep(600);
  await transition(
    ctx,
    "The last worker is canceled and the tail empties",
    async () => {
      await h.apiOk("POST", `/api/delegations/${watcher.delegationId}/cancel`);
      await page.waitForGone(WORKERS_LINE, 15_000);
      await settleLead().catch(() => undefined);
      await Bun.sleep(1_000);
    },
    SETTLES_ONCE,
  );
  await restsWithoutBlank(ctx, "The crew is done");
  const face = await page.eval(faceOnSlot);
  const name = `${ctx.reduced ? "Reduced motion · " : ""}The Lead's face settles on its slot, fully shown, once the crew is done`;
  ctx.check(name, face === "on its slot", String(face));
};

/**
 * How many px above the roster's clipped bottom edge its fade mask is already fully clear. A mask
 * image that repeats, or one sized to the whole box, reaches the edge, so a cut row still shows.
 */
const rosterClearBand = `(() => {
  const roster = document.querySelector("[data-crew-rail] [data-crew-roster]");
  if (roster === null) return "no roster";
  if (roster.scrollHeight <= roster.clientHeight + 1) return "the roster does not overflow";
  const style = getComputedStyle(roster);
  if (style.maskImage === "none") return "no fade mask";
  if (!style.maskRepeat.includes("no-repeat")) return "the mask repeats down to the edge";
  const size = style.maskSize.trim();
  if (!/\\s/.test(size)) return 0;
  const box = document.createElement("div");
  box.style.cssText = "position:absolute;visibility:hidden;height:" + roster.offsetHeight + "px";
  const image = document.createElement("div");
  image.style.height = size.replace(/^\\S+\\s+/, "");
  box.append(image);
  document.body.append(box);
  const band = roster.offsetHeight - image.offsetHeight;
  box.remove();
  return band;
})()`;

/** Where the Lead's gutter face sits against the first slot in the reading column. */
const faceOnSlot = `(() => {
  const face = document.querySelector("[data-bot-gutter]");
  const slot = document.querySelector("[data-lead-slot]");
  if (face === null || slot === null) return "no face or no slot";
  const gap = face.getBoundingClientRect().top - slot.getBoundingClientRect().top;
  const opacity = Number(getComputedStyle(face).opacity);
  return Math.abs(gap) < 1 && opacity > 0.99
    ? "on its slot"
    : "face is " + gap.toFixed(1) + "px from its slot at opacity " + opacity;
})()`;

const transitionMatrix: Scenario = {
  id: 76,
  name: "Transition matrix: every live change in the bot view moves on purpose",
  run: async (ctx) => {
    const failures: Array<string> = [];
    for (const reduced of [false, true]) {
      const matrix: Matrix = { ...ctx, failures, reduced };
      const suffix = reduced ? "-reduced" : "";
      await ctx.page.emulateReducedMotion(reduced);
      try {
        await leadOwnTransitions(matrix);
        await ctx.shot(`lead${suffix}`);
        await firstTurnTransitions(matrix);
        await ctx.shot(`first-turn${suffix}`);
        await crewTransitions(matrix);
        await ctx.shot(`crew${suffix}`);
        await railOverLongReplies(matrix);
      } finally {
        await ctx.page.emulateReducedMotion(false);
      }
    }
    ctx.note(`FAILING ${failures.length}\n${failures.join("\n")}`);
  },
};

export const TRANSITION_SCENARIOS: ReadonlyArray<Scenario> = [transitionMatrix];
