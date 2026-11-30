import type { Modifier, Page } from "./cdpDriver.ts";
import { createThread, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  askQuestion,
  pickDoor,
  queueMessages,
  resizeArea,
  settle,
  STOP,
  typeDraft,
} from "./panelLayoutKit.ts";
import {
  COMPOSER,
  composerText,
  hitBox,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
  within,
} from "./scenarioKit.ts";
import { DEFAULT_YETI, HEADSET, stubVoice, YETI } from "./voiceStubs.ts";

const MIC = '[aria-label="Dictate"], [aria-label="Stop dictation"]';
const PICKER = '[aria-label^="Microphone:"]';
const NOTICE = "[data-voice-notice]";
const MENU = '[role="menu"]';
const DRAFT = "Ship it on Friday";
const PREFERENCES = "scuttle.preferences.v1";

const textOf = async (page: Page, selector: string) =>
  String(await page.eval(`document.querySelector(${js(selector)})?.innerText ?? ""`));

const announced = (page: Page) => textOf(page, "[data-voice-status]");

const waitForText = (page: Page, selector: string, text: string) =>
  page
    .waitFor(
      `document.querySelector(${js(selector)})?.textContent.includes(${js(text)}) === true`,
      8_000,
    )
    .then(
      () => true,
      () => false,
    );

const focusedLabel = async (page: Page) =>
  String(
    await page.eval(
      `document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.innerText ?? ""`,
    ),
  );

const setVoice = (page: Page, script: string) =>
  page.eval(`(() => { const voice = window.__voice; ${script} })()`);

const plug = (page: Page, devices: ReadonlyArray<unknown>) =>
  setVoice(page, `voice.plug(${js(devices)});`);

const opened = async (page: Page) => String(await page.eval("window.__voice.opened.join()"));

const record = async (page: Page) => {
  await page.click(MIC);
  await page.waitForSelector('[aria-label="Stop dictation"]', 8_000);
  await Bun.sleep(700);
};

const dictate = async (page: Page) => {
  await record(page);
  await page.click(MIC);
};

const micGlyph = (page: Page) =>
  page.eval(`document.querySelector(${js(MIC)})?.querySelector("svg")?.innerHTML ?? ""`);

const tabTo = async (page: Page, selector: string, modifiers: ReadonlyArray<Modifier> = []) => {
  for (let i = 0; i < 8; i++) {
    if (await page.eval(`document.activeElement?.matches(${js(selector)}) === true`)) return true;
    await page.press("Tab", modifiers);
  }
  return false;
};

const openVoiceThread = async (ctx: ScenarioContext, title: string) => {
  const id = await createThread(ctx.h, ctx.fx, title);
  await waitForIdle(ctx.h, id);
  await stubVoice(ctx.page);
  await openThread(ctx, id);
  return id;
};

const formBox = (page: Page) => page.rect(`form:has(${COMPOSER})`);

const checkNotice = async (
  ctx: ScenarioContext,
  title: string,
  shot: string,
  act: () => Promise<void>,
) => {
  const { page, check } = ctx;
  const before = await formBox(page);
  await act();
  check(`${title}: shown and announced`, await waitForText(page, NOTICE, title));
  await Bun.sleep(250);
  check(`${title}: read out`, (await announced(page)).startsWith(title), await announced(page));
  const [form, notice, width] = await Promise.all([
    formBox(page),
    page.rect(`div:has(> ${NOTICE})`),
    page.eval("innerWidth"),
  ]);
  check(
    `${title}: sits above the composer inside the viewport, and the composer doesn't move`,
    form !== null &&
      notice !== null &&
      before !== null &&
      notice.y + notice.height <= form.y &&
      notice.x >= 0 &&
      notice.x + notice.width <= Number(width) &&
      within(form.y, before.y, 1) &&
      within(form.height, before.height, 1),
    { form, before, notice },
  );
  await ctx.shot(shot);
};

const problemsAt = async (ctx: ScenarioContext, threadId: string, label: string) => {
  const { page, check } = ctx;
  const steps = [
    ["voice.transcript = { text: '' };", "No speech detected", "no-speech"],
    ["voice.transcript = { error: 'Out of memory.' };", "Transcription failed", "failed"],
  ] as const;
  for (const [script, title, shot] of steps) {
    await openThread(ctx, threadId);
    await setVoice(page, script);
    await checkNotice(ctx, title, `${label}-${shot}`, () => dictate(page));
  }
  for (const [script, title, shot] of [
    ["voice.devices = [];", "No microphone found", "no-device"],
    ["voice.permission = 'denied';", "Microphone access is blocked", "denied"],
  ] as const) {
    await openThread(ctx, threadId);
    await setVoice(page, script);
    await checkNotice(ctx, title, `${label}-${shot}`, () => page.click(MIC));
  }
  check(`${label}: the draft is untouched`, (await composerText(page)) === DRAFT);
};

const trayButtonsReachable = (page: Page) =>
  page.eval(`(() => {
    const buttons = [...document.querySelectorAll('button[aria-label$="queued message 1"]')];
    return buttons.length > 0 && buttons.every((button) => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
  })()`);

const noticeInStackedThread = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const id = await askQuestion(ctx, "Voice problem in a stacked thread");
  await queueMessages(ctx, id, 3);
  await openThread(ctx, id);
  await resizeArea(ctx, 390, 961);
  await pickDoor(ctx, "Changes");
  await typeDraft(ctx, 12);
  await setVoice(page, "voice.transcript = { text: '' };");
  const before = await formBox(page);
  await dictate(page);
  check("stacked: the notice is shown", await waitForText(page, NOTICE, "No speech detected"));
  await Bun.sleep(250);
  const form = await formBox(page);
  check(
    "stacked: a tall draft, a question and a queue keep the composer in place",
    js(form) === js(before),
    { before, form },
  );
  await ctx.shot("stacked");
  for (const [name, selector] of [
    ["Dismiss", `[data-panel-layout="stacked"] ${NOTICE} [aria-label="Dismiss"]`],
    ["Stop", STOP],
  ] as const) {
    const box = asRecord(await page.eval(hitBox(selector)), name);
    check(`stacked: ${name} is on screen and clickable`, Number(box.height) >= 20, box);
  }
  await settle(ctx, id);
};

const noticeAboveTray = async (ctx: ScenarioContext) => {
  const { h, page, check } = ctx;
  const id = await createThread(h, ctx.fx, "Voice problem over a queue [slow:60]");
  await waitForRunning(h, id);
  await h.apiOk("POST", `/api/threads/${id}/turns`, { prompt: "Hold this", mode: "queue" });
  for (const width of [1440, 390, 320]) {
    await page.resize(width, 844);
    await openThread(ctx, id);
    await waitForText(page, "body", "Hold this");
    await setVoice(page, "voice.transcript = { text: '' };");
    await checkNotice(ctx, "No speech detected", `${width}-queue`, () => dictate(page));
    check(
      `${width}: the notice leaves the queued message's buttons clear`,
      (await trayButtonsReachable(page)) === true,
    );
  }
  await settle(ctx, id);
  await noticeInStackedThread(ctx);
};

const voiceStates: Scenario = {
  id: 44,
  name: "Voice problems are readable and dismissable without moving the composer",
  run: async (ctx) => {
    const { page, check } = ctx;
    const threadId = await openVoiceThread(ctx, "Voice problems");
    await typeInComposer(page, DRAFT);
    await Bun.sleep(600);
    await problemsAt(ctx, threadId, "wide");

    await openThread(ctx, threadId);
    await setVoice(page, "voice.transcript = { text: '' };");
    await page.click(COMPOSER);
    check("Keyboard reaches the dictate button", await tabTo(page, MIC));
    const idleGlyph = await micGlyph(page);
    await page.press("Enter");
    await waitForText(page, "[data-voice-status]", "Listening on Yeti Nano");
    check(
      "Listening names the microphone",
      (await announced(page)) === "Listening on Yeti Nano",
      await announced(page),
    );
    await Bun.sleep(700);
    check("Focus stays on the dictate button", (await focusedLabel(page)) === "Stop dictation");
    const recordingGlyph = await micGlyph(page);
    check(
      "Recording keeps the microphone icon, so it can't be mistaken for stopping the run",
      idleGlyph !== "" && recordingGlyph === idleGlyph,
      { idleGlyph, recordingGlyph },
    );
    await page.press("Enter");
    await waitForText(page, NOTICE, "No speech detected");
    check(
      "Keyboard reaches Try again",
      await tabTo(page, `${NOTICE} button:not([aria-label])`, ["Shift"]),
    );
    await Bun.sleep(9_000);
    check("A focused problem does not time out", await page.exists(NOTICE));
    await page.press("Enter");
    check(
      "Try again records again",
      await waitForText(page, "[data-voice-status]", "Listening on Yeti Nano"),
    );
    check("Focus moves to the composer", (await focusedLabel(page)) === "Task");
    await page.press("Escape");
    check(
      "Escape cancels and says so",
      await waitForText(page, "[data-voice-status]", "Dictation canceled"),
    );

    await dictate(page);
    await page.waitForSelector(NOTICE, 8_000);
    await page.click(`${NOTICE} [aria-label="Dismiss"]`);
    check("Dismiss closes the problem", !(await page.exists(NOTICE)));

    await setVoice(page, "voice.transcript = { text: 'at noon' };");
    await dictate(page);
    check("A transcript is inserted after the draft", await waitForText(page, COMPOSER, "at noon"));
    check("Insertion is announced", await waitForText(page, "[data-voice-status]", "inserted"));

    await page.eval(
      `localStorage.setItem(${js(PREFERENCES)}, JSON.stringify({ theme: "daylight" }))`,
    );
    for (const width of [390, 320]) {
      await page.resize(width, 700);
      await openThread(ctx, threadId);
      await page.click(COMPOSER);
      await page.press("a", ["Control"]);
      await page.press("Backspace");
      await page.type(DRAFT);
      await Bun.sleep(600);
      await problemsAt(ctx, threadId, String(width));
      await openThread(ctx, threadId);
      await record(page);
      const [pill, stop] = await Promise.all([
        page.rect('[aria-label="Cancel dictation"]'),
        page.rect('[aria-label="Stop dictation"]'),
      ]);
      check(
        `${width}: listening controls do not overlap and the page does not scroll sideways`,
        pill !== null &&
          stop !== null &&
          pill.x + pill.width <= stop.x &&
          (await page.eval("document.documentElement.scrollWidth <= innerWidth")) === true,
        { pill, stop },
      );
      await ctx.shot(`${width}-listening`);
      await page.press("Escape");
    }
    await noticeAboveTray(ctx);
  },
};

const chooseByKeyboard = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.click(COMPOSER);
  check("Keyboard reaches the microphone menu", await tabTo(page, PICKER));
  await page.press("Enter");
  await page.waitForSelector(MENU, 5_000);
  await Bun.sleep(300);
  const menu = await textOf(page, MENU);
  check(
    "The menu lists the system default and each microphone once",
    menu.includes("System default") &&
      menu.includes(HEADSET.label) &&
      !menu.includes("Default - Yeti"),
    menu,
  );
  await ctx.shot("menu");
  await page.press("End");
  await page.press("ArrowUp");
  await page.press("Enter");
  await page.waitForGone(MENU, 5_000);
  check(
    "The trigger names the chosen microphone",
    (await focusedLabel(page)) === `Microphone: ${HEADSET.label}`,
    await focusedLabel(page),
  );
};

/** The old track ends while it is being flushed, which no real device can be made to do on time. */
const switchWithLateDisconnect = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.click(PICKER);
  await page.waitForSelector(MENU, 5_000);
  await Bun.sleep(300);
  await page.eval(`(async () => {
    const old = [...window.__voice.live].find((track) => track.__device === "yeti");
    [...document.querySelectorAll('[role="menuitemradio"]')]
      .find((item) => item.innerText.includes(${js(HEADSET.label)}))
      .click();
    for (let turn = 0; turn < 20; turn += 1) await null;
    old.dispatchEvent(new Event("ended"));
  })()`);
  await page.waitFor(`window.__voice.opened.at(-1) !== "yeti"`, 5_000);
  await Bun.sleep(600);
  check(
    "A late disconnect of the previous microphone does not replace the new one",
    (await opened(page)).endsWith("yeti,headset") && !(await page.exists(NOTICE)),
    await opened(page),
  );
};

const microphoneChoice: Scenario = {
  id: 45,
  name: "Microphone menu: choose, remember, unplug, replug, and withheld names",
  run: async (ctx) => {
    const { page, check } = ctx;
    const threadId = await openVoiceThread(ctx, "Microphone choice");
    await chooseByKeyboard(ctx);
    await openThread(ctx, threadId);
    await record(page);
    check(
      "The choice survives a reload and is the one recorded",
      (await opened(page)) === "headset",
    );

    await page.click(PICKER);
    await page.waitForSelector(MENU, 5_000);
    await plug(page, [DEFAULT_YETI, YETI]);
    check(
      "Unplugging mid-recording moves to the default and says so",
      await waitForText(page, NOTICE, `${HEADSET.label} disconnected`),
    );
    check("Recording continues on the default", (await opened(page)) === "headset,default");
    check(
      "The open menu drops the unplugged microphone",
      await waitForText(page, MENU, "available"),
    );
    await ctx.shot("unplugged");
    await page.press("Escape");
    await page.waitForGone(MENU, 5_000);
    check(
      "Escape closes the menu without canceling dictation",
      await page.exists('[aria-label="Stop dictation"]'),
    );
    await page.click(MIC);
    check("What was said reaches the composer", await waitForText(page, COMPOSER, "release notes"));

    await record(page);
    check(
      "A missing saved microphone falls back and says so",
      await waitForText(page, NOTICE, `${HEADSET.label} isn’t available`),
    );
    await ctx.shot("missing");
    await page.press("Escape");
    await plug(page, [DEFAULT_YETI, YETI, HEADSET]);
    check(
      "Plugging it back in restores the choice",
      await page
        .waitForSelector(`[aria-label=${js(`Microphone: ${HEADSET.label}`)}]`, 5_000)
        .then(() => true)
        .catch(() => false),
    );

    await record(page);
    await page.click(PICKER);
    await page.waitForSelector(MENU, 5_000);
    await Bun.sleep(300);
    const yeti = await page.pick('[role="menuitemradio"]', { text: "Yeti Nano", exact: true });
    if (yeti !== null) await page.click(yeti);
    await page.waitFor(`window.__voice.opened.at(-1) === "yeti"`, 5_000);
    check(
      "Choosing another microphone switches the recording",
      await waitForText(page, "[data-voice-status]", "Listening on Yeti Nano"),
    );
    await switchWithLateDisconnect(ctx);
    await plug(page, []);
    check(
      "Losing the last microphone keeps what was heard and says so",
      await waitForText(page, NOTICE, "Microphone disconnected"),
    );
    await ctx.shot("gone");

    await openThread(ctx, threadId);
    await plug(page, []);
    await page.click(PICKER);
    check("The menu says when none is connected", await waitForText(page, MENU, "No microphone"));
    await page.press("Escape");

    await page.eval(`localStorage.removeItem(${js(PREFERENCES)})`);
    await openThread(ctx, threadId);
    await setVoice(page, "voice.answer('prompt');");
    await page.click(PICKER);
    check(
      "Names stay hidden until access is allowed",
      (await waitForText(page, MENU, "Allow access")) &&
        !(await textOf(page, MENU)).includes(YETI.label),
    );
    await ctx.shot("names-hidden");
    const allow = await page.pick('[role="menuitem"]', { text: "Allow access" });
    if (allow !== null) await page.click(allow);
    await Bun.sleep(300);
    await setVoice(page, "voice.answer('granted');");
    check("Allowing access fills the open menu", await waitForText(page, MENU, HEADSET.label));
    check("No microphone stays open", (await page.eval("window.__voice.live.size")) === 0);
    await page.press("Escape");

    await page.goto(ctx.url("/settings/voice"));
    await page.waitForSelector('[aria-label^="Microphone:"]', 10_000);
    await setVoice(page, "voice.transcript = { text: '' };");
    await page.waitFor(
      `[...document.querySelectorAll("button")].some((button) => button.innerText.trim() === "Record")`,
    );
    await Bun.sleep(600);
    const testButton = await page.pick("button", { text: "Record", exact: true });
    if (testButton !== null) {
      await page.eval(
        `document.querySelector(${js(testButton)}).scrollIntoView({ block: "center" })`,
      );
      await Bun.sleep(300);
      await page.click(testButton);
      await page.waitFor("window.__voice.live.size === 1", 5_000);
      await Bun.sleep(600);
      const stop = await page.pick("button", { text: "Stop", exact: true });
      if (stop !== null) await page.click(stop);
    }
    check("Settings reports no speech", await waitForText(page, NOTICE, "No speech detected"));
    const gap = await page.eval(`(() => {
      const notice = document.querySelector(${js(NOTICE)}).parentElement;
      const row = notice.previousElementSibling;
      return {
        divider: getComputedStyle(row).borderBottomWidth,
        border: getComputedStyle(notice).borderWidth,
        shadow: getComputedStyle(notice).boxShadow,
      };
    })()`);
    check(
      "The settings result has no divider or second border around it",
      js(gap) === js({ divider: "0px", border: "0px", shadow: "none" }),
      gap,
    );
    await ctx.shot("settings");
  },
};

export const VOICE_SCENARIOS: ReadonlyArray<Scenario> = [voiceStates, microphoneChoice];
