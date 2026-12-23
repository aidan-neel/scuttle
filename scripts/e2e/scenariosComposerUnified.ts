import type { Page } from "./cdpDriver.ts";
import {
  createThread,
  threadStatus,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  blankStepFrames,
  liveLeavingFrames,
  MIN_TRAVEL_MS,
  morphFrames,
  receiptMotion,
  scrollFrames,
  STEP_LIMIT_PX,
  startQuestionFrames,
  stopQuestionFrames,
} from "./questionMotionProbe.ts";
import { STOP } from "./panelLayoutKit.ts";
import { checkLandingTurn, checkLeadPermission } from "./turnMotion.ts";
import {
  COMPOSER,
  composerText,
  js,
  mcpDirective,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
  within,
} from "./scenarioKit.ts";
import { MIC, PICKER } from "./voiceKit.ts";
import { stubVoice } from "./voiceStubs.ts";

const PREFERENCES = "scuttle.preferences.v1";
const FORM = `form:has(${COMPOSER})`;
const SEND = '[aria-label="Send message"]';
const TRAY = '[aria-label="Queued messages"]';
const DRAWER = "[data-composer-tray]";
const QUESTION = '[aria-label="Question from the agent"]';
const RECEIPT = '[aria-label="Answered question"]';
const ROW_HEIGHT_PX = 44;
const SHELF_INSET_PX = 16;
const CONTROL_BOXES = `[...document.querySelectorAll("[data-composer] button")]
  .filter((button) => button.checkVisibility({ visibilityProperty: true }))
  .map((button) => button.getBoundingClientRect().height + "px " + getComputedStyle(button).borderRadius)`;
/** The shortest thread a stacked panel leaves, from STACKED_HALF_REM in panelLayout.ts. */
const STACKED_THREAD_PX = 480;
const OPTION_ROW_PX = 56;

const QUESTIONS_PROMPT = `Retry policy ${mcpDirective("scuttle_ask_user", {
  questions: [
    {
      header: "Scope",
      question: "Which sync should the retry policy cover?",
      options: [
        { label: "Thread sync only", description: "Leaves issue sync on today's policy." },
        { label: "Everything", description: "One policy for threads, issues and settings." },
      ],
    },
    {
      header: "Retry cap",
      question: "How long should a failed sync keep retrying before it gives up?",
      options: [
        { label: "30 seconds", description: "Matches today's cap. Fails fast." },
        { label: "2 minutes", description: "Rides out a server restart." },
        { label: "Until reconnect", description: "Never gives up." },
      ],
    },
    {
      header: "Surfaces",
      question: "Where should a paused sync show up?",
      multiSelect: true,
      options: [
        { label: "Sidebar status dot", description: "Amber while retrying." },
        { label: "Thread header", description: "A one-line banner with Retry now." },
        { label: "Desktop tray", description: "A badge on the tray icon." },
        { label: "Toast", description: "Once, on the first failure." },
      ],
    },
  ],
})}`;

const useTheme = async (page: Page, theme: string) => {
  await page.eval(
    `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: ${js(theme)} }))`,
  );
};

const leftOf = async (page: Page, selector: string) => (await page.rect(selector))?.x ?? Number.NaN;

/** Daylight draws the composer's hairline as an inset shadow, so only visible outer layers count. */
const castsShadow = (boxShadow: string) =>
  boxShadow
    .split(/,(?![^(]*\))/)
    .some(
      (layer) =>
        layer.trim() !== "none" && !layer.includes("inset") && !/rgba\(0, 0, 0, 0\)/.test(layer),
    );

const checkComposerBox = async (ctx: ScenarioContext, where: string) => {
  const { page, check } = ctx;
  const form = await page.rect(FORM);
  const [input, send] = await Promise.all([page.rect(COMPOSER), page.rect(SEND)]);
  check(
    `${where}: the composer is one ${ROW_HEIGHT_PX}px row`,
    form !== null && within(form.height, ROW_HEIGHT_PX, 1),
    form,
  );
  check(
    `${where}: Send sits beside the draft, centred on its line`,
    input !== null &&
      send !== null &&
      send.x >= input.x + input.width - 1 &&
      within(send.y + send.height / 2, input.y + input.height / 2, 1),
    { input, send },
  );
  const controls = await page.eval(CONTROL_BOXES);
  check(
    `${where}: every control shares one height and one corner`,
    Array.isArray(controls) && controls.length >= 4 && new Set(controls).size === 1,
    controls,
  );
  check(
    `${where}: Send is a 30px tile`,
    send !== null && within(send.width, 30, 0.5) && within(send.height, 30, 0.5),
    send,
  );
  check(`${where}: the dictation button is there`, await page.exists(MIC));
  check(`${where}: no microphone chevron beside it`, !(await page.exists(`${FORM} ${PICKER}`)));
  const edge = await page.style(FORM, ["border-top-width", "padding-top", "box-shadow"]);
  check(
    `${where}: a flat surface with no bezel or drop shadow`,
    edge["border-top-width"] === "0px" &&
      edge["padding-top"] === "0px" &&
      !castsShadow(edge["box-shadow"] ?? ""),
    edge,
  );
};

const checkShelves = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const [form, tray, drawer] = await Promise.all([
    page.rect(FORM),
    page.rect(TRAY),
    page.rect(DRAWER),
  ]);
  if (form === null || tray === null || drawer === null) {
    check("The tray and the drawer are both on screen", false, { form, tray, drawer });
    return;
  }
  check(
    `The queued tray is inset ${SHELF_INSET_PX}px on both sides`,
    within(tray.x - form.x, SHELF_INSET_PX, 0.5) &&
      within(form.x + form.width - (tray.x + tray.width), SHELF_INSET_PX, 0.5),
    { form, tray },
  );
  const surface = await page.style(DRAWER, ["background-color", "box-shadow", "border-top-width"]);
  check(
    "The drawer spans the composer on a transparent background with no box",
    within(drawer.x, form.x, 0.5) &&
      within(drawer.width, form.width, 0.5) &&
      surface["background-color"] === "rgba(0, 0, 0, 0)" &&
      surface["box-shadow"] === "none" &&
      surface["border-top-width"] === "0px",
    { form, drawer, surface },
  );
  const lanes = {
    queueNumber: await leftOf(page, `${TRAY} li span`),
    queueHeading: await leftOf(page, `${TRAY} h3`),
  };
  check(
    "Queue numbers and the Queued heading share a lane",
    within(lanes.queueNumber, lanes.queueHeading, 1),
    lanes,
  );
};

const steering = async (ctx: ScenarioContext) => {
  const { h, fx, page, check } = ctx;
  const id = await createThread(h, fx, "Refactor the composer tray [slow:40]");
  await waitForRunning(h, id);
  await openThread(ctx, id);
  for (const prompt of ["Then check the hover state", "After that, compare the sidebar"]) {
    await typeInComposer(page, prompt);
    await page.press("Enter", ["Alt"]);
    await page.waitFor(`document.querySelector(${js(TRAY)})?.innerText.includes(${js(prompt)})`);
  }
  check(
    "With no draft, the send slot is Stop",
    (await page.exists(`${FORM} ${STOP}`)) && !(await page.exists(SEND)),
  );
  await typeInComposer(page, "Skip the wash tokens");
  await page.waitForSelector(SEND, 5_000);
  check(
    "With a draft, a ready Send takes Stop's place",
    !(await page.exists(`${FORM} ${STOP}`)) &&
      (await page.eval(`document.querySelector(${js(SEND)}).dataset.sendState`)) === "ready",
  );
  await checkShelves(ctx);
  await ctx.shot("steer");
};

const answerQuestions = async (ctx: ScenarioContext, id: string) => {
  const { h, page, check } = ctx;
  await page.waitForSelector(QUESTION, 15_000);
  await Bun.sleep(300);
  check(
    "The question takes over the composer and hides the draft editor",
    (await page.eval(
      `(() => { const q = document.querySelector(${js(QUESTION)}); const body = document.querySelector("[data-composer-body]"); return q.closest("form") === body.closest("form") && body.hidden && body.inert; })()`,
    )) === true,
  );
  check("The drawer stays under the question", await page.exists(DRAWER));
  check(
    "It opens on question 1 of 3 with the key hint",
    (await page.text(QUESTION))?.includes("Question 1 of 3") === true &&
      (await page.text(`${QUESTION} footer`))?.includes("1–2 to pick · Enter for next") === true,
    await page.text(`${QUESTION} footer`),
  );
  await startQuestionFrames(page);
  await page.press("1");
  await page.waitFor(`document.querySelector(${js(QUESTION)}).innerText.includes("2 of 3")`);
  check("A number key picks and moves on", true);
  await Bun.sleep(500);
  const stepFrames = await stopQuestionFrames(page);
  const strength = (frame: (typeof stepFrames)[number]) =>
    frame.layers.reduce((sum, layer) => sum + layer.opacity, 0);
  const dimFrom = stepFrames.find((frame) => frame.layers.length > 0 && strength(frame) < 0.6)?.t;
  const litAgain = stepFrames.find(
    (frame) => dimFrom !== undefined && frame.t > dimFrom && strength(frame) >= 0.6,
  )?.t;
  const stepMotion = {
    frames: stepFrames.length,
    overlapping: stepFrames.filter((frame) => frame.layers.length > 1).length,
    blank: blankStepFrames(stepFrames),
    twoShown: stepFrames.filter(
      (frame) => frame.layers.filter((layer) => layer.opacity >= 0.1).length > 1,
    ).length,
    dark: stepFrames.filter(
      (frame) => frame.layers.length > 0 && frame.layers.every((layer) => layer.opacity < 0.05),
    ).length,
    dimMs: dimFrom === undefined ? 0 : Math.round((litAgain ?? Number.POSITIVE_INFINITY) - dimFrom),
    liveLeaving: liveLeavingFrames(stepFrames),
  };
  ctx.note(`STEP ${JSON.stringify(stepMotion)}`);
  check(
    "The next question takes over as the leaving one fades: never two questions at once, never dark, dim for at most 80ms, and the leaving one inert",
    stepMotion.overlapping > 0 &&
      stepMotion.twoShown === 0 &&
      stepMotion.dark === 0 &&
      stepMotion.dimMs <= 80 &&
      stepMotion.liveLeaving === 0,
    stepMotion,
  );
  await page.press("2");
  await page.waitFor(`document.querySelector(${js(QUESTION)}).innerText.includes("3 of 3")`);
  await page.press("ArrowLeft");
  await page.waitFor(`document.querySelector(${js(QUESTION)}).innerText.includes("2 of 3")`);
  check(
    "ArrowLeft goes back and the pick is still checked",
    (await page.text(`${QUESTION} [role="radio"][aria-checked="true"]`))?.includes("2 minutes") ===
      true,
  );
  await ctx.shot("question");

  const next = await page.pick(`${QUESTION} button`, { text: "Next" });
  if (next !== null) await page.click(next);
  await page.waitFor(`document.querySelector(${js(QUESTION)}).innerText.includes("Pick any")`);
  await page.press("1");
  await page.press("2");
  check(
    "Number keys toggle checkboxes on a multi-select question",
    (await page.count(`${QUESTION} [role="checkbox"][aria-checked="true"]`)) === 2,
  );
  await page.click(`${QUESTION} input[aria-label="Custom answer"]`);
  await page.type("only after the third failed attempt");
  check(
    "The hint counts the picks and the typed answer",
    (await page.text(QUESTION))?.includes("2 picked + your own · Enter sends") === true,
    await page.text(`${QUESTION} footer`),
  );
  await ctx.shot("question-last");
  await startQuestionFrames(page);
  await page.press("Enter");
  await page.waitForGone(QUESTION, 10_000);
  await page.waitForSelector(RECEIPT, 10_000);
  await Bun.sleep(600);
  const sendFrames = await stopQuestionFrames(page);
  const receipt = receiptMotion(sendFrames);
  const sendMotion = {
    ...receipt,
    morphGaps: morphFrames(sendFrames).map((frame) => Math.round(frame.gap)),
  };
  ctx.note(`SEND ${JSON.stringify(sendMotion)}`);
  check(
    `The receipt grows in over at least ${MIN_TRAVEL_MS}ms, at most ${STEP_LIMIT_PX}px per frame`,
    receipt.settled > 0 && receipt.growMs >= MIN_TRAVEL_MS && receipt.maxStep <= STEP_LIMIT_PX,
    sendMotion,
  );
  check(
    "While the composer returns and the receipt grows, the pinned transcript stays at its end every frame",
    sendMotion.morphGaps.length > 2 && sendMotion.morphGaps.every((gap) => gap <= 1),
    { ...sendMotion, frames: scrollFrames(sendFrames) },
  );
  const answers = (await page.text(RECEIPT)) ?? "";
  check(
    "The answers land as a reply receipt with each header and answer",
    ["Scope", "Thread sync only", "Retry cap", "2 minutes", "Surfaces", "Thread header"].every(
      (text) => answers.includes(text),
    ) && answers.includes("only after the third failed attempt"),
    answers,
  );
  await waitForIdle(h, id);
  await page.waitFor(`document.querySelector("[data-composer-body]").hidden === false`);
  check(
    "The composer comes back with focus",
    (await page.eval(`document.activeElement?.matches(${js(COMPOSER)}) === true`)) === true,
  );
  await ctx.shot("receipt");
};

const askThread = async (ctx: ScenarioContext) => {
  const id = await createThread(ctx.h, ctx.fx, QUESTIONS_PROMPT);
  await waitForThread(ctx.h, id, (detail) => threadStatus(detail) === "needs-input");
  return id;
};

const skipping = async (ctx: ScenarioContext, id: string) => {
  const { h, page, check } = ctx;
  await openThread(ctx, id);
  await typeInComposer(page, "keep this draft 2");
  await startQuestionFrames(page);
  await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: QUESTIONS_PROMPT });
  await page.waitForSelector(QUESTION, 15_000);
  await Bun.sleep(600);
  const arrival = morphFrames(await stopQuestionFrames(page));
  const arrivalMotion = {
    frames: arrival.length,
    gaps: arrival.map((frame) => Math.round(frame.gap)),
    turnBottoms: arrival.map((frame) => Math.round(frame.turnBottom)),
  };
  ctx.note(`ARRIVAL ${JSON.stringify(arrivalMotion)}`);
  check(
    "While the composer grows into the question, the pinned transcript stays at its end every frame",
    arrival.length > 2 && arrival.every((frame) => frame.gap <= 1),
    arrivalMotion,
  );
  await page.press("2");
  check(
    "A digit typed mid-draft does not pick an option",
    (await page.count(`${QUESTION} [aria-checked="true"]`)) === 0 &&
      (await page.text(QUESTION))?.includes("Question 1 of 3") === true,
  );
  check(
    "The card says the draft is kept",
    (await page.text(`${QUESTION} footer`))?.includes("Your draft is kept") === true,
    await page.text(`${QUESTION} footer`),
  );
  await page.click(`${QUESTION} p`);
  await page.press("Escape");
  await page.waitForGone(QUESTION, 10_000);
  check("Escape skips the question", await page.exists('[aria-label="Skipped question"]'));
  await waitForIdle(h, id);
  check(
    "Skipping answers the agent and does not stop the turn",
    (await page.eval(`document.body.innerText.includes('"dismissed":true')`)) === true,
  );
  const draft = await composerText(page);
  check("The draft survives the takeover", draft.endsWith("keep this draft 2"), draft);
};

const squeezing = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await openThread(ctx, await askThread(ctx));
  await page.waitForSelector(QUESTION, 15_000);
  await page.press("ArrowLeft");
  await page.press("ArrowRight");
  await page.press("ArrowRight");
  await page.resize(390, STACKED_THREAD_PX + 60);
  await page.eval(
    `document.querySelector(".composer-dock").parentElement.dataset.panelLayout = "stacked"`,
  );
  await Bun.sleep(400);
  const fit = await page.eval(`(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const list = document.querySelector(${js(`${QUESTION} [role="group"][aria-label]`)});
    const send = [...document.querySelectorAll(${js(`${QUESTION} button`)})].at(-1).getBoundingClientRect();
    return {
      top: box(${js(QUESTION)}).top,
      drawerBottom: box(${js(DRAWER)}).bottom,
      sendBottom: send.bottom,
      viewport: innerHeight,
      listHeight: list.clientHeight,
      scrolls: list.scrollHeight > list.clientHeight,
      sideways: document.documentElement.scrollWidth > innerWidth,
    };
  })()`);
  const box = asRecord(fit, "fit");
  check(
    "In a short stacked thread the question shrinks and its options scroll",
    Number(box.top) >= 0 &&
      Number(box.drawerBottom) <= Number(box.viewport) &&
      Number(box.sendBottom) <= Number(box.viewport) &&
      Number(box.listHeight) >= OPTION_ROW_PX &&
      box.scrolls === true &&
      box.sideways === false,
    fit,
  );
  await ctx.shot("question-short");
  await page.resize(1440, 900);
};

const unifiedComposer: Scenario = {
  id: 61,
  name: "Unified composer: one low row everywhere, send and stop, shared inset, question takeover",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await stubVoice(page);
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await useTheme(page, "obsidian");
    await page.goto(ctx.url("/"));
    await page.waitForSelector(COMPOSER, 20_000);
    await page.click('button[aria-label="New thread"]');
    await page.waitFor(`location.pathname === "/"`, 10_000);
    await page.waitForSelector(COMPOSER, 20_000);
    await Bun.sleep(600);
    await checkComposerBox(ctx, "New thread");
    check(
      "The send arrow is one stroked path, not dots",
      (await page.eval(
        `(() => { const svg = document.querySelector(${js(`${SEND} svg[data-send-arrow]`)}); return svg.querySelectorAll("path").length === 1 && svg.querySelector("circle") === null && svg.getAttribute("stroke-width") === "2"; })()`,
      )) === true,
    );
    await ctx.shot("hero");

    const idle = await createThread(h, fx, "Tidy the composer footer");
    await waitForIdle(h, idle);
    await openThread(ctx, idle);
    await checkComposerBox(ctx, "In a thread");
    await typeInComposer(page, "Also keep the send button reachable");
    await ctx.shot("thread");

    await steering(ctx);

    const asking = await askThread(ctx);
    await openThread(ctx, asking);
    await answerQuestions(ctx, asking);
    await skipping(ctx, idle);
    await squeezing(ctx);
    await checkLandingTurn(ctx);
    await checkLeadPermission(ctx);

    await useTheme(page, "daylight");
    const light = await askThread(ctx);
    await openThread(ctx, light);
    await page.waitForSelector(QUESTION, 15_000);
    await page.press("1");
    await page.waitFor(`document.querySelector(${js(QUESTION)}).innerText.includes("2 of 3")`);
    await page.press("ArrowLeft");
    await Bun.sleep(300);
    check(
      "Daylight keeps the takeover in the light theme",
      (await page.eval("document.documentElement.dataset.appearance")) === "light",
    );
    await ctx.shot("daylight-question");
    await openThread(ctx, idle);
    await ctx.shot("daylight-thread");
    await useTheme(page, "obsidian");
  },
};

export const COMPOSER_UNIFIED_SCENARIOS: ReadonlyArray<Scenario> = [unifiedComposer];
