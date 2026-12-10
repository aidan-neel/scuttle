import type { Modifier, Page } from "./cdpDriver.ts";
import { createThread, waitForIdle, waitForRunning } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  askQuestion,
  door,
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
import {
  dictate,
  MENU,
  MIC,
  NOTICE,
  opened,
  PICKER,
  plug,
  record,
  setVoice,
  textOf,
  waitForText,
} from "./voiceKit.ts";
import { DEFAULT_YETI, HEADSET, stubVoice, YETI } from "./voiceStubs.ts";

const DRAFT = "Ship it on Friday";
const PREFERENCES = "scuttle.preferences.v1";

const announced = (page: Page) => textOf(page, "[data-voice-status]");

const focusedLabel = async (page: Page) =>
  String(
    await page.eval(
      `document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.innerText ?? ""`,
    ),
  );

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
  if (!(await page.exists(door("Changes")))) {
    ctx.note("Skipped the stacked panel check: the thread's right sidebar is hidden.");
    await settle(ctx, id);
    return;
  }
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

const SETTINGS = "main";

const openVoiceSettings = async (ctx: ScenarioContext) => {
  await ctx.page.goto(ctx.url("/settings/voice"));
  await ctx.page.waitForSelector(PICKER, 10_000);
  await Bun.sleep(400);
};

const chooseByKeyboard = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await openVoiceSettings(ctx);
  await page.focus(PICKER);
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
  await page.press("Enter");
  await page.waitForGone(MENU, 5_000);
  check(
    "The trigger names the chosen microphone",
    (await focusedLabel(page)) === `Microphone: ${HEADSET.label}`,
    await focusedLabel(page),
  );
};

const microphoneChoice: Scenario = {
  id: 45,
  name: "Microphone choice in Settings: choose, remember, unplug, replug, and withheld names",
  run: async (ctx) => {
    const { page, check } = ctx;
    const threadId = await openVoiceThread(ctx, "Microphone choice");
    check(
      "The composer has the dictation button and no microphone menu",
      (await page.exists(MIC)) && !(await page.exists(PICKER)),
    );
    await chooseByKeyboard(ctx);
    await openThread(ctx, threadId);
    await record(page);
    check(
      "The choice made in Settings is the one recorded in the thread",
      (await opened(page)) === "headset",
    );

    await plug(page, [DEFAULT_YETI, YETI]);
    check(
      "Unplugging mid-recording moves to the default and says so",
      await waitForText(page, NOTICE, `${HEADSET.label} disconnected`),
    );
    check("Recording continues on the default", (await opened(page)) === "headset,default");
    await ctx.shot("unplugged");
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
    await record(page);
    check(
      "Plugging it back in restores the choice",
      (await opened(page)).endsWith("headset"),
      await opened(page),
    );
    await plug(page, []);
    check(
      "Losing the last microphone keeps what was heard and says so",
      await waitForText(page, NOTICE, "Microphone disconnected"),
    );
    await ctx.shot("gone");

    await openVoiceSettings(ctx);
    await plug(page, [DEFAULT_YETI, YETI]);
    check(
      "Settings says the saved microphone is not available",
      await waitForText(page, SETTINGS, "Not available. Using the system default."),
    );

    await page.eval(`localStorage.removeItem(${js(PREFERENCES)})`);
    await openVoiceSettings(ctx);
    await plug(page, []);
    check(
      "Settings says when none is connected",
      await waitForText(page, SETTINGS, "No microphone connected"),
    );
    await plug(page, [DEFAULT_YETI, YETI, HEADSET]);
    await setVoice(page, "voice.answer('prompt');");
    check(
      "Names stay hidden until access is allowed",
      await waitForText(page, SETTINGS, "allow access and list microphones"),
    );
    await page.click(PICKER);
    await page.waitForSelector(MENU, 5_000);
    check("The menu lists no microphone by name", !(await textOf(page, MENU)).includes(YETI.label));
    await ctx.shot("names-hidden");
    await page.press("Escape");
    await page.waitForGone(MENU, 5_000);
    await setVoice(page, "voice.answer('granted');");
    await Bun.sleep(300);
    await page.click(PICKER);
    check("Allowing access fills the menu", await waitForText(page, MENU, HEADSET.label));
    check("No microphone stays open", (await page.eval("window.__voice.live.size")) === 0);
    await page.press("Escape");
    await page.waitForGone(MENU, 5_000);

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
