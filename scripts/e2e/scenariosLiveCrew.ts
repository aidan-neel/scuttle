import { createAgent, createThread, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asArray, asRecord } from "./json.ts";
import {
  COMPOSER_CLEAR,
  COVERED_PROBE_INERT,
  COVERED_TABBABLE,
  PLACE_COVERED_PROBE,
  RAIL,
  RAIL_CLEARANCE,
  RAIL_LAYOUT,
  RAIL_REWRAP,
  RAIL_SLIDE,
  RAIL_TEXT_FIT,
  SAMPLE_RAIL_OPENING,
  SWITCH_FILTERS,
} from "./liveCrewRail.ts";
import {
  js,
  mcpDirective,
  type Scenario,
  type ScenarioContext,
  succeeds,
  TAB,
} from "./scenarioKit.ts";
import { type CrewSeed, delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const THEME_KEY = "scuttle.preferences.v1";
const TAIL = "[data-bot-tail]";
const WORKERS_LINE = '[data-crew-row="live"]';
const CREW_HEADER = `${WORKERS_LINE} > div > :is(button, p)`;
const LEAD_WORK_ROW = '[data-work-row="working"]';
const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const COMPOSER = "[data-composer-input]";
const QUESTION = '[aria-label="Question from the agent"]';
const STOP = 'form button[aria-label="Stop running turn"]';
const GLIDE_MAX_PX_PER_FRAME = 40;
const QUESTION_PROMPT = `Pick a fixture ${mcpDirective("scuttle_ask_user", {
  questions: [
    {
      header: "Fixture",
      question: "Which fixture should the bench keep?",
      options: [
        { label: "The 40 MB one", description: "Matches production." },
        { label: "A trimmed one", description: "Runs faster." },
      ],
    },
  ],
})}`;

interface Lead {
  readonly agentId: string;
  readonly primaryThreadId: string;
}

const startWorker = (ctx: ScenarioContext, lead: Lead, title: string, brief: string) =>
  delegateFromCaptain(ctx, lead, title, brief);

const askForPermission = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
    runtimeMode: "approval-required",
  });
  await ctx.h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
    message: "Run the tests before the push [permission]",
  });
};

const glides = (layout: Record<string, unknown>, minTravel: number) =>
  Number(layout.columnTravel) > minTravel &&
  Number(layout.columnMaxRate) <= Math.min(GLIDE_MAX_PX_PER_FRAME, Number(layout.columnTravel) / 3);

const checkRailText = async (ctx: ScenarioContext, where: string) => {
  const fit = asRecord(await ctx.page.eval(RAIL_TEXT_FIT), "rail text fit");
  ctx.check(
    `${where} the rail's summary fits with no ellipsis and still says who needs you`,
    fit.summaryCut === false && String(fit.summary).includes("needs you"),
    fit,
  );
  ctx.check(
    `${where} the pending worker request shows whole`,
    fit.asking !== null && asArray(fit.askingCut, "cut request").length === 0,
    fit,
  );
  ctx.check(
    `${where} a worker list cut by its scroller fades at the bottom`,
    fit.listFades === true,
    fit,
  );
};

const noOverflow = async (ctx: ScenarioContext) => {
  const widths = await ctx.page.eval(
    "[document.documentElement.scrollWidth, document.documentElement.clientWidth]",
  );
  return Array.isArray(widths) && widths[0] === widths[1];
};

const railPeekButton = (seed: CrewSeed) =>
  `[...document.querySelectorAll(${js(`${RAIL} li`)})].find((li) => li.innerText.includes(${js(seed.key)}))?.querySelector("button[aria-pressed]")`;

const focusInComposer = (ctx: ScenarioContext) =>
  ctx.page.eval(`document.activeElement?.closest(${js(COMPOSER)}) != null`);

/** Escape goes to an open question first, then the composer's Stop, and only then to the rail. */
const escapeOrder = async (ctx: ScenarioContext, lead: Lead) => {
  const { h, page, check } = ctx;
  await page.resize(1440, 900);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(WORKERS_LINE, 20_000);
  await page.click(SHOW_RAIL);
  await page.waitForSelector(RAIL, 5_000);
  await page.focus(COMPOSER);
  await page.press("Escape");
  const stopped = await succeeds(waitForIdle(h, lead.primaryThreadId));
  check(
    "Escape in the composer stops the running turn before it closes the rail",
    stopped && (await page.exists(RAIL)),
  );
  await page.waitForGone(STOP, 30_000);
  await page.focus(COMPOSER);
  await page.press("Escape");
  const closed = await succeeds(page.waitForGone(RAIL, 5_000));
  check(
    "Escape in an empty composer with nothing running closes the rail and keeps the caret",
    closed && (await focusInComposer(ctx)) === true,
  );

  const asker = await createThread(h, ctx.fx, QUESTION_PROMPT);
  await page.goto(ctx.url(`/threads/${asker}`));
  await page.waitForSelector(QUESTION, 15_000);
  await page.waitForSelector(SHOW_RAIL, 10_000);
  await page.click(SHOW_RAIL);
  await page.waitForSelector(RAIL, 5_000);
  await Bun.sleep(300);
  await page.click(`${QUESTION} p`);
  await page.press("Escape");
  const skipped = await succeeds(page.waitForGone(QUESTION, 10_000));
  check(
    "With a question open, Escape skips the question and leaves the rail open",
    skipped && (await page.exists(RAIL)),
  );
  check(
    "Skipping the question does not send focus to the rail toggle",
    (await page.eval(
      "document.activeElement?.getAttribute('aria-label')?.endsWith('live crew rail') ?? false",
    )) === false,
  );
  await succeeds(waitForIdle(h, asker));
  await page.focus(COMPOSER);
  await page.press("Escape");
  check("The next Escape closes the rail", await succeeds(page.waitForGone(RAIL, 5_000)));
};

const liveCrewTail: Scenario = {
  id: 67,
  name: "Live crew: Lead work row and crew row end the transcript, optional rail, sidebar and tab cues",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Scuttle Lead");
    const asking = await startWorker(ctx, lead, "Drop the 40 MB fixture", "Look at the fixture");
    await settleCrew(ctx, asking);
    const shell = await startWorker(ctx, lead, "Rerun the bench", "Rerun it [shell:240]");
    await startWorker(ctx, lead, "Watch the cache hit rate", "Watch it [slow:240]");
    const done = await startWorker(ctx, lead, "Sort bots by last activity", "Sort them");
    await settleCrew(ctx, done);
    await askForPermission(ctx, asking);
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
      prompt: "Check the rerun [shellnote:240]",
    });
    await waitForRunning(h, lead.primaryThreadId);

    await page.resize(1440, 940);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKERS_LINE, 20_000);
    check("No crew dock sits above the composer", !(await page.exists("[data-crew-dock]")));
    const crewLine = await succeeds(
      page.waitFor(
        `document.querySelector(${js(CREW_HEADER)})?.textContent.endsWith("working")`,
        20_000,
      ),
    );
    check(
      "One crew row names the running workers while the Lead works on its own turn",
      crewLine && (await page.count(WORKERS_LINE)) === 1,
      await page.text(WORKERS_LINE).catch(() => null),
    );
    const workRow = await succeeds(
      page.waitForSelector(`${LEAD_WORK_ROW} [data-lead-slot]`, 15_000),
    );
    const header = String(await page.text(LEAD_WORK_ROW).catch(() => ""));
    check("The Lead's face sits on its work row", workRow, header);
    check(
      "The work row reads Working for with a live clock",
      /^Working for \d/.test(header),
      header,
    );
    check(
      "The work row's clock is the only clock: the crew row drops its own while the Lead works",
      (await page.count("[data-reading-column] :is([data-work-live], [data-crew-clock])")) === 1,
    );

    const askShown = await succeeds(
      page.waitFor(
        `[...document.querySelectorAll(${js(`${TAIL} [data-crew-ask] button`)})].some((b) => b.textContent.trim() === "Allow once")`,
        20_000,
      ),
    );
    check("A worker's permission ask answers inline at the end of the transcript", askShown);

    await page.eval(SAMPLE_RAIL_OPENING);
    check(
      "The crew row opens its own roster, not the rail",
      (await page.eval(`document.querySelector(${js(CREW_HEADER)})?.tagName`)) === "BUTTON",
    );
    await page.click(SHOW_RAIL);
    await page.waitForSelector(RAIL, 5_000);
    await Bun.sleep(800);
    const slide = asRecord(await page.eval(RAIL_SLIDE), "rail slide");
    check(
      "The rail slides open instead of popping in",
      Number(slide.first) === 0 &&
        Number(slide.last) > 200 &&
        Number(slide.maxRate) <= Number(slide.last) / 3,
      slide,
    );
    const overlay = asRecord(await page.eval(RAIL_LAYOUT), "rail layout");
    check(
      "Opening the rail at 1440px never rewraps the transcript",
      asArray(overlay.columnWidths, "column widths").length === 1,
      overlay,
    );
    check(
      "At 1440px the rail floats so the bot keeps its gutter avatar",
      !overlay.docked && Number(overlay.gutterAvatars) > 0,
      overlay,
    );
    check(
      "Opening the floating rail glides the transcript aside instead of jumping",
      glides(overlay, 50),
      overlay,
    );
    const peek = await succeeds(page.waitFor(`Boolean(${railPeekButton(shell)})`, 15_000));
    check("The rail lists the worker running a shell call", peek);
    if (peek) await page.eval(`${railPeekButton(shell)}.click()`);
    const tail = await succeeds(
      page.waitFor(
        `document.querySelector(${js(`${RAIL} [role="log"]`)})?.innerText.includes("recoder case")`,
        10_000,
      ),
    );
    check("Peek shows the worker's real output tail", tail);
    for (const [width, height] of [
      [1440, 940],
      [1440, 900],
      [1280, 800],
    ] as const) {
      await page.resize(width, height);
      await Bun.sleep(500);
      const clear = asRecord(await page.eval(COMPOSER_CLEAR), "composer clearance");
      check(
        `At ${width}x${height} the open rail stays off the composer`,
        clear.clear === true,
        clear,
      );
      check(
        `At ${width}x${height} Send/Stop stays visible and clickable with the rail open`,
        clear.clickable === true,
        clear,
      );
      const room = asRecord(await page.eval(RAIL_CLEARANCE), "rail clearance");
      check(
        `At ${width}x${height} the open rail hides no part of the conversation`,
        asArray(room.cut, "cut").length === 0 && Number(room.columnRight) <= Number(room.railLeft),
        room,
      );
      check(
        `At ${width}x${height} the bot's gutter avatar stays on screen beside the rail`,
        room.avatarsOnScreen === true,
        room,
      );
      const covered = asArray(await page.eval(COVERED_TABBABLE), "covered controls");
      check(
        `At ${width}x${height} nothing under the rail stays in the Tab order`,
        covered.length === 0,
        covered,
      );
      await checkRailText(ctx, `At ${width}x${height}`);
      if (height !== 940) await ctx.shot(`rail-open-${width}x${height}`);
    }
    for (const [toggle, motion] of [
      [HIDE_RAIL, "closing"],
      [SHOW_RAIL, "opening"],
    ] as const) {
      await page.eval(SAMPLE_RAIL_OPENING);
      await page.click(toggle);
      await Bun.sleep(800);
      const glide = asRecord(await page.eval(RAIL_LAYOUT), "rail layout");
      check(
        `At 1280x800 ${motion} the rail rewraps the column once and glides it without a jump`,
        glides(glide, 20) &&
          asArray(glide.columnWidths, "column widths").length === 2 &&
          Number(glide.gutterRoom) >= 36,
        glide,
      );
      const rewrap = asRecord(
        await page.eval(`${RAIL_REWRAP}(${GLIDE_MAX_PX_PER_FRAME})`),
        "rail rewrap",
      );
      const rewraps = asArray(rewrap.rewraps, "rewraps").map((r) => asRecord(r, "rewrap"));
      check(
        `At 1280x800 ${motion} the rail, the column rewraps under a crossfade`,
        rewraps.length === 1 && Number(rewraps[0]?.opacity) < 0.8,
        rewrap,
      );
      check(
        `At 1280x800 ${motion} the rail, no control moves faster than ${GLIDE_MAX_PX_PER_FRAME}px per frame`,
        Number(rewrap.controls) > 0 && asArray(rewrap.jumps, "jumps").length === 0,
        rewrap,
      );
    }
    await page.resize(1100, 800);
    await Bun.sleep(500);
    const over = asRecord(await page.eval(COMPOSER_CLEAR), "composer clearance");
    check(
      "Too narrow to sit beside the column, the rail floats over it and ends above the composer",
      Number(over.railBottom) <= Number(over.composerTop) && over.clickable === true,
      over,
    );
    check(
      "Over the conversation, nothing under the rail stays in the Tab order",
      asArray(await page.eval(COVERED_TABBABLE), "covered controls").length === 0,
    );
    await page.resize(1440, 940);
    await page.eval(PLACE_COVERED_PROBE);
    const probeCovered = await succeeds(page.waitFor(`${COVERED_PROBE_INERT} === true`, 3_000));
    check("A control the rail covers goes inert while it is open", probeCovered);
    await page.click(HIDE_RAIL);
    const probeFreed = await succeeds(page.waitFor(`${COVERED_PROBE_INERT} === false`, 3_000));
    check("Closing the rail gives the covered control back", probeFreed);
    await page.eval(`document.querySelector("[data-covered-probe]")?.remove()`);
    check(
      "Closing the rail returns focus to the toggle that opened it",
      (await page.eval("document.activeElement?.getAttribute('aria-label')")) ===
        "Show live crew rail",
    );
    await page.waitForGone(RAIL, 5_000);
    check("The page has no horizontal overflow at 1440px", await noOverflow(ctx));

    const subtitle = String(
      await page.eval(
        `document.querySelector('[aria-labelledby="agents-heading"] [data-live-subtitle]')?.textContent ?? ""`,
      ),
    );
    check(
      "The sidebar row says which worker needs you",
      subtitle.includes(`${asking.key} needs your OK`),
      subtitle,
    );
    check("The rail is off until someone opens it", !(await page.exists(RAIL)));
    await Bun.sleep(1_200);
    await ctx.shot("obsidian-tail");

    await page.goto(ctx.url(`/threads/${shell.childThreadId}`));
    const leadTab = `[...document.querySelectorAll(${js(TAB)})].find((tab) => tab.textContent.includes("Scuttle Lead"))`;
    const tabTimer = await succeeds(
      page.waitFor(`/\\d+s$/.test((${leadTab})?.textContent.trim() ?? "")`, 10_000),
    );
    check(
      "A background tab with a running turn shows its turn time",
      tabTimer,
      await page.eval(`(${leadTab})?.textContent ?? null`),
    );
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKERS_LINE, 20_000);

    await page.click(SHOW_RAIL);
    const railOpen = await succeeds(page.waitForSelector(RAIL, 5_000));
    check("The rail toggle opens the Live Crew Rail", railOpen);
    const tape = await page.count(`${RAIL} ol[aria-label="Activity"] li`);
    check("The rail's tape lists live transitions", tape > 0, tape);
    check("The page has no horizontal overflow with the rail open", await noOverflow(ctx));
    const filters = asRecord(await page.eval(SWITCH_FILTERS), "filters");
    const steps = asArray(filters.steps, "filter steps").map((step) =>
      asRecord(step, "filter step"),
    );
    check("Switching Activity filters keeps the list mounted", filters.kept === true, filters);
    check(
      "Rows leaving a filter fade out in place",
      Number(steps[0]?.leaving) > 0 && steps.every((step) => step.steady === true),
      steps,
    );
    check(
      "Each filter settles on as many rows as its count",
      steps.length === 3 && steps.every((step) => step.rows === step.count),
      steps,
    );
    await Bun.sleep(600);
    await ctx.shot("obsidian-rail-open");
    await page.focus(`${RAIL} [aria-label="Filter activity"] button`);
    await page.press("Escape");
    await page.waitForGone(RAIL, 5_000);
    check(
      "Escape in the rail closes it and returns focus to its toggle",
      (await page.eval("document.activeElement?.getAttribute('aria-label')")) ===
        "Show live crew rail",
    );

    await page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`,
    );
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKERS_LINE, 20_000);
    check(
      "The daylight theme is applied",
      (await page.eval("document.documentElement.dataset.appearance")) === "light",
    );
    await Bun.sleep(1_200);
    await ctx.shot("daylight-tail");

    await page.resize(1600, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKERS_LINE, 20_000);
    await page.eval(SAMPLE_RAIL_OPENING);
    await page.click(SHOW_RAIL);
    await page.waitForSelector(RAIL, 5_000);
    await Bun.sleep(800);
    const docked = asRecord(await page.eval(RAIL_LAYOUT), "rail layout");
    check("At 1600px the rail docks beside the transcript", docked.docked === true, docked);
    check(
      "Docking the rail never rewraps the transcript or hides the gutter avatar",
      asArray(docked.columnWidths, "column widths").length === 1 &&
        Number(docked.gutterAvatars) > 0,
      docked,
    );
    check(
      "Docking the rail glides the transcript to its new centre instead of jumping",
      glides(docked, 50),
      docked,
    );
    await checkRailText(ctx, "Docked at 1600px");
    await ctx.shot("daylight-rail-docked");
    await page.eval(SAMPLE_RAIL_OPENING);
    await page.click(HIDE_RAIL);
    await page.waitForGone(RAIL, 5_000);
    await Bun.sleep(400);
    const undocked = asRecord(await page.eval(RAIL_LAYOUT), "rail layout");
    check(
      "Undocking the rail glides the transcript back instead of jumping",
      glides(undocked, 50),
      undocked,
    );

    await page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" }))`,
    );
    await page.resize(740, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKERS_LINE, 20_000);
    check("The page has no horizontal overflow at 740px", await noOverflow(ctx));
    await page.click(SHOW_RAIL);
    await page.waitForSelector(RAIL, 5_000);
    await Bun.sleep(500);
    const railRect = await page.rect(RAIL);
    check(
      "At 740px the rail floats inside the window",
      railRect !== null && railRect.x >= 0 && railRect.x + railRect.width <= 741,
      railRect,
    );
    check("The rail adds no horizontal overflow at 740px", await noOverflow(ctx));
    await page.click(HIDE_RAIL);
    await page.waitForGone(RAIL, 5_000);
    await Bun.sleep(800);
    await ctx.shot("narrow-740");

    await escapeOrder(ctx, lead);

    await h
      .apiOk("POST", `/api/threads/${lead.primaryThreadId}/workers/stop`, {})
      .catch(() => undefined);
    await h
      .apiOk("POST", `/api/threads/${lead.primaryThreadId}/interrupt`, {})
      .catch(() => undefined);
    await h
      .apiOk("POST", `/api/threads/${asking.childThreadId}/interrupt`, {})
      .catch(() => undefined);
    const folded = await succeeds(page.waitForGone(WORKERS_LINE, 30_000));
    check(
      "The crew row stops being live once the Lead and its crew stop",
      folded,
      asRecord(
        await page.eval(`({ text: document.querySelector(${js(TAIL)})?.innerText ?? null })`),
        "tail",
      ),
    );
  },
};

export const LIVE_CREW_SCENARIOS: ReadonlyArray<Scenario> = [liveCrewTail];
