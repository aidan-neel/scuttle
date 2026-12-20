import {
  createThread,
  getThreadDetail,
  threadOf,
  threadStatus,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  bodyIncludes,
  checkTouchTarget,
  COMPOSER,
  composerText,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  succeeds,
  typeInComposer,
} from "./scenarioKit.ts";
import { CARD, STOP } from "./panelLayoutKit.ts";
import { delegateFromCaptain, settleCrew, startCaptain } from "./scenariosCrew.ts";

const SEND = '[aria-label="Send message"]';
const SCROLLER = ".scroll-fade-y:has(article[data-turn-id])";
const DISABLED_TEXT = 'Provider "E2E Fake" is disabled. Enable it in Settings.';

const tall = (label: string, lines = 60) =>
  Array.from({ length: lines }, (_, i) => `${label} line ${i + 1}`).join("\n");

const pillText = (ctx: ScenarioContext) =>
  ctx.page.eval(
    `[...document.querySelectorAll("button")].map((b) => b.textContent.trim()).find((t) => t === "Input needed" || t === "Scroll to end") ?? null`,
  );

const waitForPill = (ctx: ScenarioContext, label: string, text: string | null) =>
  ctx.page
    .waitFor(
      `(() => { const t = [...document.querySelectorAll("button")].map((b) => b.textContent.trim()).find((x) => x === "Input needed" || x === "Scroll to end") ?? null; return t === ${js(text)}; })()`,
      4_000,
    )
    .then(() => ctx.check(label, true))
    .catch(async () => ctx.check(label, false, await pillText(ctx)));

const scrollTo = async (ctx: ScenarioContext, top: number) => {
  await ctx.page.scrollBy(SCROLLER, top);
  await Bun.sleep(600);
};

const checkPermissionPill = async (
  ctx: ScenarioContext,
  surface: string,
  threadId: string,
  ask: () => Promise<unknown>,
) => {
  const { h, page, check } = ctx;
  const asked = ask();
  await waitForThread(h, threadId, (detail) => threadStatus(detail) === "needs-input");
  await page.waitForSelector(CARD, 10_000);
  await Bun.sleep(1_000);
  await scrollTo(ctx, -6_000);
  await waitForPill(ctx, `${surface}: scrolled away, the pill reads Input needed`, "Input needed");
  const status = `[...document.querySelectorAll('[role="status"]')].filter((el) => el.textContent.trim() === "Input needed").length`;
  check(`${surface}: one polite announcement`, (await page.eval(status)) === 1);
  await ctx.shot(`${surface}-input-needed`);
  const composerTop = `document.querySelector(${js(COMPOSER)}).getBoundingClientRect().top`;
  const composerBefore = Number(await page.eval(composerTop));
  const pill = await page.pick("button", { text: "Input needed", exact: true });
  if (pill !== null) await page.click(pill);
  await Bun.sleep(700);
  const focus = asRecord(
    await page.eval(`(() => {
      const card = document.querySelector(${js(CARD)});
      const box = card.getBoundingClientRect();
      const view = card.closest(".scroll-fade-y").getBoundingClientRect();
      return { focused: document.activeElement === card, inView: box.top >= view.top && box.bottom <= view.bottom };
    })()`),
    "focus",
  );
  check(
    `${surface}: the pill shows and focuses the card`,
    focus.focused === true && focus.inView === true,
    focus,
  );
  const composerAfter = Number(await page.eval(composerTop));
  check(
    `${surface}: the composer stays where it was`,
    Math.abs(composerAfter - composerBefore) <= 1,
    { composerBefore, composerAfter },
  );
  await page
    .waitFor(
      `![...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Input needed")`,
      4_000,
    )
    .then(() => check(`${surface}: the pill no longer asks for input`, true))
    .catch(async () =>
      check(`${surface}: the pill no longer asks for input`, false, await pillText(ctx)),
    );
  check(`${surface}: still announced only once`, (await page.eval(status)) === 1);
  await ctx.shot(`${surface}-card-focused`);
  await scrollTo(ctx, -6_000);
  await waitForPill(ctx, `${surface}: scrolling away asks again`, "Input needed");
  const approvalId = await page.eval(
    `document.querySelector(${js(CARD)}).getAttribute("data-approval-id")`,
  );
  await h.apiOk("POST", `/api/threads/${threadId}/approvals/${String(approvalId)}`, {
    optionId: "allow",
  });
  await asked;
  await waitForIdle(h, threadId);
  await waitForPill(ctx, `${surface}: answered, it reads Scroll to end again`, "Scroll to end");
  check(`${surface}: answered, the card closes`, await succeeds(page.waitForGone(CARD, 4_000)));
};

const permissionPill: Scenario = {
  id: 41,
  name: "A permission out of view turns the scroll pill into Input needed",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const thread = await createThread(h, fx, tall("History"), {
      runtimeMode: "approval-required",
    });
    await waitForIdle(h, thread);
    const captain = await startCaptain(ctx, "Permission Agent", tall("History"));
    await h.apiOk("PATCH", `/api/threads/${captain.primaryThreadId}`, {
      runtimeMode: "approval-required",
    });

    for (const [surface, id, path] of [
      ["thread", thread, `/threads/${thread}`],
      ["agent", captain.primaryThreadId, `/bots/${captain.agentId}`],
    ] as const) {
      await page.goto(ctx.url(path));
      await page.waitForSelector(COMPOSER, 20_000);
      await checkPermissionPill(ctx, surface, id, () =>
        h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: `${tall("Ask")}\n[permission]` }),
      );
    }

    const seed = await delegateFromCaptain(ctx, captain, "Asking worker", "Build it [slow:20]");
    await waitForRunning(h, seed.childThreadId);
    await checkPermissionPill(ctx, "hidden turn", captain.primaryThreadId, async () => {
      const asked = h.apiOk("POST", `/api/delegations/${seed.delegationId}/ask`, {
        question: "Which port? [permission]",
      });
      await page.waitForSelector(CARD, 20_000);
      check(
        "hidden turn: no turn in the transcript holds the card",
        !(await page.exists(`article[data-turn-id] ${CARD}`)),
      );
      return asked;
    });
    await settleCrew(ctx, seed);
  },
};

const threadErrorNotice: Scenario = {
  id: 42,
  name: "A thread error without a failed turn shows above the composer and survives reload",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const id = await createThread(h, fx, "Notice [slow:4]");
    await waitForRunning(h, id);
    await h.apiOk("POST", `/api/threads/${id}/turns`, {
      prompt: "Hold this message",
      mode: "queue",
    });
    await openThread(ctx, id);
    const provider = `/api/providers/${fx.model.providerId}`;
    const notices = `[...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent)`;
    try {
      await h.apiOk("PATCH", provider, { enabled: false });
      await waitForThread(h, id, (detail) => threadStatus(detail) === "error");
      const shown = await succeeds(
        page.waitFor(`${notices}.includes(${js(DISABLED_TEXT)})`, 8_000),
      );
      check("The provider error shows in the notice slot", shown, await page.eval(notices));
      check(
        "The queued message stays in the transcript",
        (await page.eval(
          `document.querySelector("[data-queued-bubble]")?.innerText.includes("Hold this message")`,
        )) === true,
      );
      await ctx.shot("notice");
      await openThread(ctx, id);
      check(
        "The notice survives a reload",
        (await page.eval(`${notices}.includes(${js(DISABLED_TEXT)})`)) === true,
      );
      await page.eval(
        `[...document.querySelectorAll('[role="alert"]')].forEach((el) => { el.textContent = ${js(`${"long ".repeat(800)}${"x".repeat(900)}`)}; })`,
      );
      await page.resize(390, 600);
      await Bun.sleep(500);
      const fit = asRecord(
        await page.eval(`(() => {
          const box = document.querySelector(${js(COMPOSER)}).getBoundingClientRect();
          return { bottom: box.bottom, top: box.top, overflow: document.documentElement.scrollWidth - innerWidth };
        })()`),
        "fit",
      );
      check(
        "Long text keeps the composer on screen at 390",
        Number(fit.top) > 100 && Number(fit.bottom) < 600 && Number(fit.overflow) <= 0,
        fit,
      );
      await ctx.shot("long-notice-390");
    } finally {
      await h.apiOk("PATCH", provider, { enabled: true });
    }
    await page.resize(1440, 900);
    await openThread(ctx, id);
    await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "Recover" });
    await waitForIdle(h, id);
    const cleared = await succeeds(page.waitFor(`${notices}.length === 0`, 8_000));
    check("The notice clears when the thread leaves the error state", cleared);

    const failed = await createThread(h, fx, "Fails [fail]");
    await waitForThread(h, failed, (detail) => threadStatus(detail) === "error");
    await openThread(ctx, failed);
    const status = asRecord(threadOf(await getThreadDetail(h, failed)).status, "status");
    const times = await page.eval(
      `document.body.innerText.split(${js(String(status.message))}).length - 1`,
    );
    check("A failed turn's error shows once, in the turn", times === 1, { times, status });
    await ctx.shot("failed-turn");
  },
};

const stopSendSlot: Scenario = {
  id: 43,
  name: "Stop and Send share one slot while a run has a draft",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    // The next turn quotes this stopped reply, and the fake agent obeys the first [slow] it sees,
    // so the steered turn below inherits the delay and must finish within waitForIdle.
    const id = await createThread(h, fx, "Stop beside send [slow:15]");
    await waitForRunning(h, id);
    await openThread(ctx, id);
    await page.waitForSelector(STOP, 10_000);
    check("Without a draft there is only Stop", !(await page.exists(SEND)));
    const stopBox = await page.rect(STOP);

    await page.emulatePhone(390, 844);
    await Bun.sleep(500);
    check(
      "The emulated phone reports a coarse pointer",
      (await page.eval(`matchMedia("(pointer: coarse)").matches`)) === true,
    );
    await checkTouchTarget(ctx, "At 390 on touch Stop is 44px", STOP);
    await page.resize(1440, 900);
    await Bun.sleep(300);

    await typeInComposer(page, "Keep this draft");
    await page.waitForSelector(SEND, 5_000);
    const sendBox = await page.rect(SEND);
    check("With a draft Send takes Stop's place", !(await page.exists(STOP)));
    check(
      "Send sits where Stop was",
      stopBox !== null &&
        sendBox !== null &&
        Math.abs(stopBox.x + stopBox.width - (sendBox.x + sendBox.width)) <= 1,
      { stopBox, sendBox },
    );
    await ctx.shot("send-in-stop-slot");

    await page.emulatePhone(390, 844);
    await Bun.sleep(500);
    await checkTouchTarget(ctx, "At 390 on touch Send is 44px", SEND);
    await page.resize(1440, 900);

    await page.click(COMPOSER);
    await page.press("Escape");
    await waitForIdle(h, id);
    check(
      "Esc stops the run and keeps the draft",
      (await composerText(page)) === "Keep this draft",
    );
    await page.waitForGone(STOP, 5_000);

    await page.click(COMPOSER);
    await page.press("End");
    await page.type(" [slow:15]");
    await page.press("Enter");
    await waitForRunning(h, id);
    await page.waitForSelector(STOP, 5_000);
    await typeInComposer(page, "Steer it");
    await page.press("Enter");
    await bodyIncludes(page, "Steer it");
    const detail = await waitForIdle(h, id);
    const turns = Array.isArray(detail.turns) ? detail.turns : [];
    const last = asRecord(turns.at(-1), "lastTurn");
    check(
      "Enter sends the draft into the run instead of stopping it",
      String(last.userMessage).includes("Steer it") && last.status === "completed",
      { message: last.userMessage, status: last.status },
    );
  },
};

export const RUN_STATE_SCENARIOS: ReadonlyArray<Scenario> = [
  permissionPill,
  threadErrorNotice,
  stopSendSlot,
];
