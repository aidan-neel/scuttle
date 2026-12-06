import { createAgent, threadStatus, waitForThread } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { js, mcpDirective, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const QUESTION = '[aria-label="Question from the agent"]';
const SUBMIT = `${QUESTION} footer button:last-of-type`;
const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const RAIL = "[data-crew-rail]";
const SAMPLE_CAP_MS = 4_000;
const SETTLED_FRAMES = 10;

const ASK = `Two calls ${mcpDirective("scuttle_ask_user", {
  questions: [
    {
      header: "Ship with",
      question: "Which fix should land first?",
      options: [
        { label: "Idempotency keys", description: "Keys retried charges on event.id." },
        { label: "Retry backoff", description: "Spaces replays out." },
      ],
    },
    {
      header: "Ship with",
      question: "What should land in the same PR?",
      multiSelect: true,
      options: [
        { label: "Idempotency key migration", description: "Backfills keys for in-flight events." },
        { label: "Retry-storm alert", description: "Pages when retries spike above 5%." },
        { label: "Changelog entry", description: "One line under Payments." },
      ],
    },
  ],
})}`;

const sampleSubmit = `new Promise((resolve) => {
  const frames = [];
  const start = performance.now();
  let steady = 0;
  const tick = () => {
    const button = document.querySelector(${js(SUBMIT)});
    if (button) {
      const range = document.createRange();
      range.selectNodeContents(button);
      const box = button.getBoundingClientRect();
      const inner = box.right - parseFloat(getComputedStyle(button).paddingRight);
      const right = range.getBoundingClientRect().right;
      const last = frames.at(-1);
      const width = Math.round(box.width * 10) / 10;
      const sending = button.textContent.trim().startsWith("Send answers");
      steady = sending && last !== undefined && last.button === width ? steady + 1 : 0;
      frames.push({
        at: Math.round(performance.now() - start),
        text: button.textContent.trim(),
        button: width,
        content: Math.round((right - box.left) * 10) / 10,
        clipped: right > inner + 0.5,
      });
    }
    const done = steady >= ${SETTLED_FRAMES} || performance.now() - start > ${SAMPLE_CAP_MS};
    if (!done) requestAnimationFrame(tick);
    else resolve(frames);
  };
  requestAnimationFrame(tick);
})`;

const checkAdvance = async (ctx: ScenarioContext, where: string) => {
  const { page, check } = ctx;
  await page.waitFor(`document.querySelector(${js(QUESTION)})?.innerText.includes("1 of 2")`);
  // Headless Chromium reports a software renderer, which turns button width morphs off.
  await page.eval("delete document.documentElement.dataset.render");
  await page.eval(`void (window.__submitFrames = ${sampleSubmit})`);
  await page.press("1");
  const frames = await page.eval("window.__submitFrames");
  const list = Array.isArray(frames) ? frames.map((frame) => asRecord(frame, "frame")) : [];
  const sends = list.filter((frame) => String(frame.text).startsWith("Send answers"));
  const clipped = list.filter((frame) => frame.clipped === true);
  check(`${where}: the button switches from Next to Send answers`, sends.length > 0, list.at(-1));
  check(`${where}: no frame clips the submit label`, clipped.length === 0, clipped.slice(0, 4));
  await ctx.shot(`question-submit-${where.replaceAll(" ", "-")}`);
  await page.press("ArrowLeft");
};

const questionSubmitLabel: Scenario = {
  id: 71,
  name: "Question card: Next to Send answers never clips the submit label",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Payments Lead");
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: ASK });
    await waitForThread(
      h,
      lead.primaryThreadId,
      (detail) => threadStatus(detail) === "needs-input",
    );

    await page.resize(1440, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(QUESTION, 20_000);
    await checkAdvance(ctx, "wide");

    await page.click(SHOW_RAIL);
    await page.waitForSelector(RAIL, 10_000);
    await checkAdvance(ctx, "wide with rail");

    await page.click(HIDE_RAIL);
    await page.waitForGone(RAIL, 10_000);
    await page.resize(740, 900);
    await page.waitForSelector(QUESTION, 10_000);
    await checkAdvance(ctx, "narrow");

    const overflow = await page.eval(
      "document.documentElement.scrollWidth > document.documentElement.clientWidth",
    );
    check("The narrow page does not scroll sideways", overflow === false);
    await page.resize(1440, 900);
  },
};

export const QUESTION_SUBMIT_SCENARIOS: ReadonlyArray<Scenario> = [questionSubmitLabel];
