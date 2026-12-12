import {
  ALIGN_HELPER,
  centreOffset,
  FACE_MOTION,
  LIVE_CLOCKS,
  namesInInputBlue,
  WORK_ROW_FACES,
  WORK_ROW_STYLE,
  workerAligns,
} from "./botPolishProbes.ts";
import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asArray, asRecord } from "./json.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";
import { type CrewSeed, delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const THEME_KEY = "scuttle.preferences.v1";
const WORK_ROW = "[data-work-row] button";
const CREW_ROW = "[data-crew-row]";
const CREW_HEADER = `${CREW_ROW} :is([data-crew-header], p)`;
const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const HEADER_FACE = `document.querySelector("main header:has(h2) .bot-identicon")`;
/** The face's painted centre may sit this far from the capitals' midline. */
const ALIGN_TOLERANCE_PX = 1;

interface Lead {
  readonly agentId: string;
  readonly primaryThreadId: string;
}

type Align = Record<string, unknown> & { readonly offset: number };

const centred = (measured: Align | null) =>
  measured !== null && Math.abs(measured.offset) <= ALIGN_TOLERANCE_PX;

const checkWorkerAligns = async (
  ctx: ScenarioContext,
  rows: string,
  text: string,
  where: string,
) => {
  await ctx.page.eval(ALIGN_HELPER);
  const all = asArray(await ctx.page.eval(workerAligns(rows, text)), where).map(
    (entry) => asRecord(entry, where) as Align,
  );
  ctx.check(
    `${where}: every worker face is centred on its name within ${ALIGN_TOLERANCE_PX}px`,
    all.length > 0 && all.every(centred),
    all,
  );
};

const checkFaces = async (ctx: ScenarioContext, where: string) => {
  const faces = asRecord(await ctx.page.eval(FACE_MOTION), "faces");
  ctx.check(`${where}: no face in the transcript wears a ring`, faces.ringed === 0, faces);
  ctx.check(
    `${where}: no face in the transcript animates`,
    asArray(faces.moving, "moving").length === 0,
    faces,
  );
  const rowFaces = await ctx.page.eval(WORK_ROW_FACES);
  const clocks = await ctx.page.eval(LIVE_CLOCKS);
  ctx.check(
    `${where}: no face sits on a work row and at most one live clock runs`,
    rowFaces === 0 && Number(clocks) <= 1,
    { rowFaces, clocks },
  );
};

/** A crop of the row around the column's centre line, to show the row sits centred. */
const zoomCentred = async (ctx: ScenarioContext, selector: string, name: string) => {
  const box = await ctx.page.eval(`(() => {
    const row = document.querySelector(${js(selector)})?.getBoundingClientRect();
    const lane = document.querySelector("[data-reading-column]")?.getBoundingClientRect();
    return row && lane ? { mid: lane.left + lane.width / 2, top: row.top } : null;
  })()`);
  if (box === null) return;
  const { mid, top } = asRecord(box, "row box");
  await ctx.zoom(name, { x: Number(mid) - 180, y: Number(top) - 10, width: 360, height: 48 }, 3);
};

const checkCentred = async (ctx: ScenarioContext, selector: string, what: string) => {
  const offset = await ctx.page.eval(centreOffset(selector));
  ctx.check(
    `${what} is centred on the reading column within 1px`,
    typeof offset === "number" && Math.abs(offset) <= 1,
    offset,
  );
};

const workInset = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const button = document.querySelector(${js(WORK_ROW)});
    const column = button?.closest("[data-reading-column]");
    return column ? button.getBoundingClientRect().left - column.getBoundingClientRect().left : null;
  })()`);

const checkSenderAlignment = async (ctx: ScenarioContext, timer: unknown, width: number) => {
  const sender = await workInset(ctx);
  ctx.check(
    `At ${width}px the timer and sender share the same inset within 1px`,
    typeof timer === "number" &&
      typeof sender === "number" &&
      Math.abs(timer - sender) <= 1 &&
      Math.abs(sender - 44) <= 1,
    { timer, sender },
  );
};

const workingBeforeOutput = async (ctx: ScenarioContext, lead: Lead) => {
  const { h, page, check } = ctx;
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
    prompt: "Find out why Stripe charges twice [silent][shell:14]",
  });
  await waitForRunning(h, lead.primaryThreadId);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector('[data-work-row="working"]', 20_000);
  await Bun.sleep(2600);
  const text = String(await page.text(WORK_ROW));
  check("Before output the work row reads Working for Ns", /^Working for \d+s/.test(text), text);
  const style = await page.eval(WORK_ROW_STYLE);
  check(
    "The work row is 13px, weight 400, with no spinner",
    JSON.stringify(style) === JSON.stringify({ weight: "400", size: "13px", spinner: false }),
    style,
  );
  const wideTimer = await workInset(ctx);
  check(
    "No separate Thinking row or Lead line repeats the work row's clock",
    !(await page.exists("[data-bot-lead], [data-presence]")),
  );
  await checkFaces(ctx, "Working");
  const mood = await page.eval(`${HEADER_FACE}?.dataset.mood`);
  check(
    "The conversation header's face wears a busy mood while the turn runs",
    /^(working|thinking)$/.test(String(mood)),
    mood,
  );
  await ctx.shot("working-pre-output");
  const narrowTimer = await narrowWorking(ctx);
  await waitForIdle(h, lead.primaryThreadId);
  await page.waitForSelector('[data-work-row="receipt"]', 10_000);
  const receipt = String(await page.text(WORK_ROW)).trim();
  check(
    "A quiet Activity toggle replaces the timer when work finishes",
    receipt === "Activity",
    receipt,
  );
  const named = await page.eval(
    `[...document.querySelectorAll("[data-work-row]")].filter((row) => /Scuttle Lead|failed/.test(row.innerText)).length`,
  );
  check("No work row repeats the bot's name or a failed count", named === 0, named);
  await checkSenderAlignment(ctx, wideTimer, 1440);
  await page.resize(760, 900);
  await checkSenderAlignment(ctx, narrowTimer, 760);
  await page.resize(1440, 900);
};

const narrowWorking = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.resize(760, 900);
  await Bun.sleep(700);
  check("Narrow, the work row still carries no face", (await page.eval(WORK_ROW_FACES)) === 0);
  const timer = await workInset(ctx);
  await page.resize(1440, 900);
  await Bun.sleep(500);
  return timer;
};

const startCrew = async (ctx: ScenarioContext, lead: Lead) => [
  await delegateFromCaptain(ctx, lead, "Idempotency-key table", "Add the table [slow:40]"),
  await delegateFromCaptain(ctx, lead, "Check the key before charging", "Check it [shell:40]"),
  await delegateFromCaptain(ctx, lead, "Replay test", "Write the test [slow:40]"),
];

const crewCollapsed = async (ctx: ScenarioContext, crew: ReadonlyArray<CrewSeed>) => {
  const { page, check } = ctx;
  await page.waitForSelector(`${CREW_ROW}[data-crew-row="live"]`, 20_000);
  await page.waitFor(
    `document.querySelector(${js(CREW_HEADER)})?.innerText.trim().endsWith("working")`,
    10_000,
  );
  await Bun.sleep(1200);
  const header = String(await page.text(CREW_HEADER));
  const names = crew.map((seed) => seed.key);
  check(
    "Collapsed, the one crew row names every worker as working, with no Waiting on or clock",
    !header.includes("Waiting on") &&
      names.every((name) => header.includes(name)) &&
      header.trim().endsWith("working"),
    header,
  );
  const blue = asRecord(await page.eval(namesInInputBlue(`${CREW_ROW} [data-crew-name]`)), "names");
  check(
    "The worker IDs are the highlighted input blue, with no faces beside them",
    blue.count === 3 && blue.blue === true && !(await page.exists(`${CREW_HEADER} .bot-identicon`)),
    blue,
  );
  check(
    "The handoff line, the Lead's crew line and the workers line are one row",
    (await page.count(CREW_ROW)) === 1 &&
      !(await page.exists("[data-crew-handoff], [data-crew-workers], [data-bot-lead]")),
  );
  await checkCentred(ctx, CREW_HEADER, "Crew working");
  await checkFaces(ctx, "Crew collapsed");
  await ctx.shot("crew-collapsed");
  await zoomCentred(ctx, CREW_HEADER, "alignment-crop-working");
};

const crewExpanded = async (
  ctx: ScenarioContext,
  crew: ReadonlyArray<CrewSeed>,
  shot: string,
  withPeek: boolean,
) => {
  const { page, check } = ctx;
  await page.click(`${CREW_ROW} button[aria-expanded="false"]`);
  await page.waitForSelector(`${CREW_ROW} [data-crew-worker]`, 5_000);
  await page.waitFor(`document.querySelector('${CREW_HEADER} [data-leaving]') === null`, 5_000);
  const header = String(await page.text(CREW_HEADER));
  check("Open, the header counts the workers", header.startsWith("3 workers working"), header);
  const rows = await page.eval(
    `[...document.querySelectorAll("[data-crew-worker]")].map((row) => [row.getBoundingClientRect().height, row.querySelector(".bot-identicon").getBoundingClientRect().height])`,
  );
  check(
    "Worker rows are 30px with 20px faces",
    JSON.stringify(rows) === "[[30,20],[30,20],[30,20]]",
    rows,
  );
  await checkWorkerAligns(ctx, "[data-crew-worker]", "a", "Open roster");
  const shell = crew[1];
  if (!withPeek || shell === undefined) {
    await Bun.sleep(600);
    return ctx.shot(shot);
  }
  const peek = `[data-crew-worker=${js(shell.childThreadId)}] button[aria-expanded]`;
  const opened = await succeeds(page.waitForSelector(peek, 15_000));
  if (opened) await page.click(peek);
  const shown = await succeeds(
    page.waitFor(`document.querySelector('${CREW_ROW} [role="log"]')?.innerText.length > 0`, 8_000),
  );
  check("Peek opens the worker's live output under its row", opened && shown);
  const indent = await page.eval(`(() => {
    const log = document.querySelector('${CREW_ROW} [role="log"]');
    const name = document.querySelector('[data-crew-worker=${js(shell.childThreadId)}] a');
    return log && name ? Math.round(log.getBoundingClientRect().left - name.getBoundingClientRect().left) : null;
  })()`);
  check("Peek is indented to the name lane", indent === 0, indent);
  await Bun.sleep(600);
  await ctx.shot(shot);
};

const railOpen = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.click(SHOW_RAIL);
  await page.waitFor(
    `document.querySelector(${js(`${CREW_ROW} button[aria-expanded]`)}) === null`,
    5_000,
  );
  await Bun.sleep(900);
  const text = String(await page.text(CREW_HEADER));
  check(
    "With the Crew Rail open the stream row only counts, with no chevron",
    text.startsWith("3 workers working") &&
      !(await page.exists(`${CREW_ROW} button[aria-expanded]`)),
    text,
  );
  await ctx.shot("rail-open");
  await page.click(HIDE_RAIL);
  await page.waitForSelector(`${CREW_ROW} button[aria-expanded]`, 5_000);
};

const narrow = async (ctx: ScenarioContext) => {
  const { page } = ctx;
  await page.resize(760, 900);
  await Bun.sleep(700);
  await checkCentred(ctx, CREW_HEADER, "Narrow crew working");
  await ctx.shot("crew-narrow");
  await page.resize(1440, 900);
  await Bun.sleep(500);
};

const daylight = async (ctx: ScenarioContext, lead: Lead, crew: ReadonlyArray<CrewSeed>) => {
  const { page, check } = ctx;
  await page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(`${CREW_ROW}[data-crew-row="live"]`, 20_000);
  check(
    "Daylight is applied",
    (await page.eval("document.documentElement.dataset.appearance")) === "light",
  );
  await checkFaces(ctx, "Daylight");
  await crewExpanded(ctx, crew, "daylight-crew", false);
  await page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" }))`);
};

const finished = async (ctx: ScenarioContext, lead: Lead, crew: ReadonlyArray<CrewSeed>) => {
  const { h, page, check } = ctx;
  for (const seed of crew) {
    for (let attempt = 0; attempt < 3 && !(await succeeds(settleCrew(ctx, seed))); attempt += 1);
  }
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(`${CREW_ROW}[data-crew-row="done"]`, 20_000);
  const receipt = String(await page.text(CREW_HEADER));
  check(
    "Finished, the row freezes into one faceless receipt line with how long the round took",
    /finished, worked for \d+s/.test(receipt) && !(await page.exists(`${CREW_ROW} .bot-identicon`)),
    receipt,
  );
  await checkCentred(ctx, CREW_HEADER, "The crew receipt");

  const worker = crew[0];
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
    prompt: `All landed: \`stripe_event_keys\` [thread:${worker?.childThreadId ?? ""}]`,
  });
  await waitForIdle(h, lead.primaryThreadId);
  const proseLink = `.response-prose a[href=${js(`/threads/${worker?.childThreadId ?? ""}`)}]`;
  await page.waitForSelector(proseLink, 15_000);
  check(
    "A worker link in prose is a plain link with no face",
    !(await page.exists(`${proseLink} .bot-identicon`)),
  );
  const pill = await page.style(".response-prose code", [
    "background-color",
    "padding-left",
    "border-top-left-radius",
    "font-family",
  ]);
  check(
    "Inline code is a pill: 8% white, 6px across, 5px radius, Geist Mono",
    pill["background-color"] === "rgba(255, 255, 255, 0.08)" &&
      pill["padding-left"] === "6px" &&
      pill["border-top-left-radius"] === "5px" &&
      String(pill["font-family"]).includes("Geist Mono"),
    pill,
  );
  await checkFaces(ctx, "Settled");
  await ctx.shot("settled");
};

const botPolish: Scenario = {
  id: 77,
  name: "Bot view polish: one work row with no face, one crew row",
  run: async (ctx) => {
    const lead = await createAgent(ctx.h, ctx.fx, "Scuttle Lead");
    await ctx.page.resize(1440, 900);
    await workingBeforeOutput(ctx, lead);
    const crew = await startCrew(ctx, lead);
    await ctx.page.goto(ctx.url(`/bots/${lead.agentId}`));
    await crewCollapsed(ctx, crew);
    await crewExpanded(ctx, crew, "crew-expanded-peek", true);
    await railOpen(ctx);
    await narrow(ctx);
    await daylight(ctx, lead, crew);
    await finished(ctx, lead, crew);
  },
};

export const BOT_POLISH_SCENARIOS: ReadonlyArray<Scenario> = [botPolish];
