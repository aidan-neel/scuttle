import {
  ALIGN_HELPER,
  centreOffset,
  FACE_MOTION,
  LEAD_ROW_ALIGN,
  LEAD_SLOTS,
  LEAD_SPOT,
  LIVE_CLOCKS,
  namesInInputBlue,
  OVERLAPS,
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
const CREW_HEADER = `${CREW_ROW} :is(button[aria-expanded], p)`;
const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
/** The face's painted centre may sit this far from the capitals' midline. */
const ALIGN_TOLERANCE_PX = 1;
/** `-left-9`: the Lead's face sits in the gutter, 36px left of the reading column. */
const GUTTER_X_PX = -36;
const CREW_LEAD_FACE = `${CREW_ROW} [data-lead-slot]`;

interface Lead {
  readonly agentId: string;
  readonly primaryThreadId: string;
}

type Align = Record<string, unknown> & { readonly offset: number };

const align = async (ctx: ScenarioContext, expression: string, what: string) => {
  await ctx.page.eval(ALIGN_HELPER);
  const measured = await ctx.page.eval(expression);
  return measured === null ? null : (asRecord(measured, what) as Align);
};

const centred = (measured: Align | null) =>
  measured !== null && Math.abs(measured.offset) <= ALIGN_TOLERANCE_PX;

const checkLeadAlign = async (ctx: ScenarioContext, where: string) => {
  const measured = await align(ctx, LEAD_ROW_ALIGN, where);
  ctx.check(
    `${where}: the Lead's face is centred on the text's capitals within ${ALIGN_TOLERANCE_PX}px`,
    centred(measured),
    measured,
  );
  return measured;
};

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

const checkFaces = async (ctx: ScenarioContext, where: string, slots: 0 | 1) => {
  const faces = asRecord(await ctx.page.eval(FACE_MOTION), "faces");
  ctx.check(`${where}: no face in the transcript wears a ring`, faces.ringed === 0, faces);
  ctx.check(
    `${where}: no face in the transcript hops or floats up and down`,
    asArray(faces.moving, "moving").length === 0,
    faces,
  );
  ctx.check(
    `${where}: ${slots} Lead slot${slots === 1 ? "" : "s"} and at most one live clock`,
    (await ctx.page.eval(LEAD_SLOTS)) === slots && Number(await ctx.page.eval(LIVE_CLOCKS)) <= 1,
    { slots: await ctx.page.eval(LEAD_SLOTS), clocks: await ctx.page.eval(LIVE_CLOCKS) },
  );
};

const zoomOn = async (ctx: ScenarioContext, measured: Align | null, name: string) => {
  if (measured === null) return;
  const face = asRecord(measured.faceRect, "face rect");
  const text = asRecord(measured.textRect, "text rect");
  const top = Math.min(Number(face.y), Number(text.y)) - 10;
  const bottom = Math.max(Number(face.y) + Number(face.height), Number(text.y) + 18) + 10;
  await ctx.zoom(name, { x: Number(face.x) - 12, y: top, width: 200, height: bottom - top }, 4);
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

const leadSpot = async (ctx: ScenarioContext) => {
  const spot = await ctx.page.eval(LEAD_SPOT);
  return spot === null ? null : asRecord(spot, "lead spot");
};

/** The Lead's face sits at `x` from the column's left edge, centred on its work row's text. */
const checkLeadSpot = async (ctx: ScenarioContext, where: string, x: number) => {
  const spot = await leadSpot(ctx);
  ctx.check(
    `${where}: the Lead's face sits ${x}px from the reading column's left edge`,
    spot?.x === x,
    spot,
  );
  return checkLeadAlign(ctx, where);
};

const workingBeforeOutput = async (ctx: ScenarioContext, lead: Lead) => {
  const { h, page, check } = ctx;
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
    prompt: "Find out why Stripe charges twice [silent][shell:14]",
  });
  await waitForRunning(h, lead.primaryThreadId);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector('[data-work-row="working"] [data-lead-slot]', 20_000);
  await Bun.sleep(2600);
  const text = String(await page.text(WORK_ROW));
  check("Before output the work row reads Working for Ns", /^Working for \d+s/.test(text), text);
  const style = await page.eval(WORK_ROW_STYLE);
  check(
    "The work row is 13px, weight 400, with no spinner",
    JSON.stringify(style) === JSON.stringify({ weight: "400", size: "13px", spinner: false }),
    style,
  );
  await checkCentred(ctx, WORK_ROW, "Working for");
  check(
    "No separate Thinking row or Lead line repeats the work row's clock",
    !(await page.exists("[data-bot-lead], [data-presence]")),
  );
  await checkFaces(ctx, "Working", 1);
  const mood = await page.eval(
    `document.querySelector("[data-lead-slot] .bot-identicon")?.dataset.mood`,
  );
  check(
    "The Lead's face beside Working for wears a busy mood",
    /^(working|thinking)$/.test(String(mood)),
    mood,
  );
  const measured = await checkLeadSpot(ctx, "Working for", GUTTER_X_PX);
  const working = await leadSpot(ctx);
  await ctx.shot("working-pre-output");
  await zoomOn(ctx, measured, "alignment-crop-working");
  await narrowWorking(ctx);
  await waitForIdle(h, lead.primaryThreadId);
  await page.waitForSelector('[data-work-row="receipt"]', 10_000);
  check(
    "Once the turn settles the row freezes into a Worked for receipt",
    /^Worked for \d+s/.test(String(await page.text(WORK_ROW))),
  );
  await checkCentred(ctx, WORK_ROW, "Worked for");
  await Bun.sleep(600);
  const settled = await leadSpot(ctx);
  check(
    "The settled Worked for row keeps the Lead's face in the same spot",
    working !== null && JSON.stringify(settled) === JSON.stringify(working),
    { working, settled },
  );
};

const narrowWorking = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.resize(760, 900);
  await Bun.sleep(700);
  check(
    "Narrow, the Lead's face stays on its work row",
    await page.exists('[data-work-row="working"] [data-lead-slot] .bot-identicon'),
  );
  await checkCentred(ctx, WORK_ROW, "Narrow Working for");
  await checkLeadSpot(ctx, "Narrow Working for", 0);
  await page.resize(1440, 900);
  await Bun.sleep(500);
};

const startCrew = async (ctx: ScenarioContext, lead: Lead) => [
  await delegateFromCaptain(ctx, lead, "Idempotency-key table", "Add the table [slow:40]"),
  await delegateFromCaptain(ctx, lead, "Check the key before charging", "Check it [shell:40]"),
  await delegateFromCaptain(ctx, lead, "Replay test", "Write the test [slow:40]"),
];

const crewCollapsed = async (ctx: ScenarioContext, crew: ReadonlyArray<CrewSeed>) => {
  const { page, check } = ctx;
  await page.waitForSelector(`${CREW_ROW}[data-crew-row="live"]`, 20_000);
  await page.waitFor(`document.querySelector(${js(CREW_HEADER)})?.innerText.includes("·")`, 10_000);
  await Bun.sleep(1200);
  const header = String(await page.text(CREW_HEADER));
  const names = crew.map((seed) => seed.key);
  check(
    "Collapsed, the one crew row names every worker and shows one clock",
    header.startsWith("Waiting on") &&
      names.every((name) => header.includes(name)) &&
      /· \d+s/.test(header),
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
  await checkCentred(ctx, CREW_HEADER, "Waiting on");
  check("Waiting on carries no Lead face", !(await page.exists(CREW_LEAD_FACE)));
  await checkFaces(ctx, "Crew collapsed", 1);
  await ctx.shot("crew-collapsed");
  await zoomCentred(ctx, CREW_HEADER, "alignment-crop-waiting");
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
  check("Open, the header counts the workers", header.startsWith("Waiting on 3 workers"), header);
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
  await page.waitForSelector(`${CREW_ROW} button:disabled`, 5_000);
  await Bun.sleep(900);
  const text = String(await page.text(`${CREW_ROW} button:disabled`));
  check(
    "With the Crew Rail open the stream row only counts, with no chevron",
    text.startsWith("Waiting on 3 workers") &&
      !(await page.exists(`${CREW_ROW} button[aria-expanded]`)),
    text,
  );
  await ctx.shot("rail-open");
  await page.click(HIDE_RAIL);
  await page.waitForSelector(`${CREW_ROW} button[aria-expanded]`, 5_000);
};

const narrow = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.resize(760, 900);
  await Bun.sleep(700);
  await checkCentred(ctx, CREW_HEADER, "Narrow Waiting on");
  check("Narrow, the crew row still carries no Lead face", !(await page.exists(CREW_LEAD_FACE)));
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
  await checkFaces(ctx, "Daylight", 1);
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
    "Finished, the row freezes into a receipt led by the workers' faces",
    /finished · \d+s/.test(receipt) &&
      (await page.count(`${CREW_ROW} [data-face-row] .bot-identicon`)) === 3,
    receipt,
  );
  check("The receipt's faces never overlap", (await page.eval(OVERLAPS)) === 0);
  await checkCentred(ctx, CREW_HEADER, "The crew receipt");
  check("The receipt carries no Lead face", !(await page.exists(CREW_LEAD_FACE)));
  await checkWorkerAligns(
    ctx,
    `${CREW_ROW} button[aria-expanded]`,
    "[data-crew-receipt]",
    "Receipt",
  );

  const worker = crew[0];
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
    prompt: `All landed: \`stripe_event_keys\` [thread:${worker?.childThreadId ?? ""}]`,
  });
  await waitForIdle(h, lead.primaryThreadId);
  await page.waitForSelector(".response-prose a .bot-identicon", 15_000);
  await page.eval(ALIGN_HELPER);
  const prose = await page.eval(
    `window.__align(document.querySelector(".response-prose a .bot-identicon"), document.querySelector(".response-prose a .bot-identicon").closest("a"))`,
  );
  check(
    `A worker link in prose carries the worker's face, centred within ${ALIGN_TOLERANCE_PX}px`,
    centred(prose === null ? null : (asRecord(prose, "prose") as Align)),
    prose,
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
  await checkFaces(ctx, "Settled", 1);
  const landed = await succeeds(
    page.waitFor(
      `(() => {
        const newest = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
        const face = newest?.querySelector("[data-work-row] [data-lead-slot]:not([data-leaving])");
        return face != null && Number(getComputedStyle(face).opacity) > 0.99;
      })()`,
      8_000,
    ),
  );
  const settled = await leadSpot(ctx);
  check(
    "Settled, the Lead's face sits in the gutter on the newest turn's work row",
    landed && settled?.x === GUTTER_X_PX,
    settled,
  );
  await checkLeadAlign(ctx, "Settled");
  await ctx.shot("settled");
};

const botPolish: Scenario = {
  id: 77,
  name: "Bot view polish: one Lead face, one work row, one crew row",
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
