import type { Page } from "./cdpDriver.ts";
import { createAgent, createThread, getThreadDetail, turnsOf, waitForIdle } from "./fixtures.ts";
import {
  clickSidebarThread,
  COMPOSER,
  composerText,
  js,
  openThread,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import { MENU, MIC, NOTICE, PICKER, plug, record, setVoice, waitForText } from "./voiceKit.ts";
import { HEADSET, stubVoice } from "./voiceStubs.ts";

const DICTATED = "Ship the release notes";
const DRAFTS = "scuttle.composerDrafts.v1";
const FINISH = '[aria-label="Finish dictation"], [aria-label="Stop dictation"]';
const IN_COMPOSER = `form:has(${COMPOSER}) ${NOTICE}`;

const turnCount = async (ctx: ScenarioContext, id: string) =>
  turnsOf(await getThreadDetail(ctx.h, id)).length;

const savedDraft = async (page: Page, key: string) =>
  String(
    await page.eval(
      `(JSON.parse(localStorage.getItem(${js(DRAFTS)}) ?? "[]").find((entry) => entry.key === ${js(key)}))?.text ?? ""`,
    ),
  );

const liveMicrophones = async (page: Page) => Number(await page.eval("window.__voice.live.size"));

const newThread = async (ctx: ScenarioContext, title: string) => {
  const id = await createThread(ctx.h, ctx.fx, title);
  await waitForIdle(ctx.h, id);
  return id;
};

const draftIn = async (ctx: ScenarioContext, id: string, text: string) => {
  await clickSidebarThread(ctx.page, id);
  await typeInComposer(ctx.page, text);
  await Bun.sleep(600);
};

const enterWhileRecording = async (page: Page) => {
  await setVoice(page, "voice.hold = true;");
  await record(page);
  await page.click(COMPOSER);
  await page.press("Enter");
  await Bun.sleep(500);
};

const release = async (page: Page) => {
  await page.eval("window.__voice.release?.()");
  await Bun.sleep(2_500);
};

const sendThenSwitch = async (ctx: ScenarioContext, spoken: boolean) => {
  const { page, check } = ctx;
  const suffix = spoken ? "spoken" : "silent";
  const a = await newThread(ctx, `Dictation sender ${suffix}`);
  const b = await newThread(ctx, `Dictation bystander ${suffix}`);
  await openThread(ctx, a);
  await draftIn(ctx, b, "bravo is half written");
  await draftIn(ctx, a, "alpha is ready");
  await setVoice(page, `voice.transcript = { text: ${js(spoken ? DICTATED : "")} };`);
  const turnsA = await turnCount(ctx, a);
  const turnsB = await turnCount(ctx, b);
  await enterWhileRecording(page);
  await clickSidebarThread(page, b);
  await release(page);

  check(
    `Enter on a ${suffix} recording sends nothing from the thread now on screen`,
    (await turnCount(ctx, b)) === turnsB,
    `B had ${turnsB} turns, now ${await turnCount(ctx, b)}`,
  );
  check(
    `The unfinished draft on screen stays put after a ${suffix} recording`,
    (await composerText(page)) === "bravo is half written",
    await composerText(page),
  );
  if (spoken) {
    check(
      "The dictated text lands in the saved draft of the thread that dictated",
      (await savedDraft(page, `thread:${a}`)).includes(DICTATED),
      await savedDraft(page, `thread:${a}`),
    );
    check(
      "A tells the user where the text went, with a link",
      (await waitForText(page, "body", "saved to a draft")) &&
        (await page.exists(`a[href="/threads/${a}"]`)),
    );
  }
  check("The thread that dictated was not sent either", (await turnCount(ctx, a)) === turnsA);
};

const leaveWhileRecording = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const a = await newThread(ctx, "Dictation walks away");
  const agent = await createAgent(ctx.h, ctx.fx, "Dictation helper");
  const places: ReadonlyArray<readonly [string, string]> = [
    ["settings", "/settings/general"],
    ["home", "/"],
    ["issues", "/issues"],
    ["an agent", `/agents/${agent.agentId}`],
  ];
  for (const [name, path] of places) {
    await openThread(ctx, a);
    await record(page);
    await page.eval(
      `(() => { history.pushState({}, "", ${js(path)}); dispatchEvent(new PopStateEvent("popstate")); })()`,
    );
    await page.waitFor(`location.pathname === ${js(path)}`, 10_000);
    await Bun.sleep(900);
    const visible = await page.exists(FINISH);
    check(`A live microphone has a stop control on ${name}`, visible);
    if (name === "settings") await ctx.shot("recording-on-settings");
    if (visible) await page.click(FINISH);
    else await page.press("Escape");
    await Bun.sleep(1_500);
    check(
      `The microphone is closed after stopping on ${name}`,
      (await liveMicrophones(page)) === 0,
    );
  }
};

const noticeStaysWithComposer = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const a = await newThread(ctx, "Dictation notice owner");
  const b = await newThread(ctx, "Dictation notice bystander");
  await openThread(ctx, a);
  await draftIn(ctx, b, "bravo");
  await clickSidebarThread(page, a);
  await setVoice(page, "voice.transcript = { text: '' };");
  await record(page);
  await page.click(MIC);
  await page.waitForSelector(NOTICE, 5_000);
  await clickSidebarThread(page, b);
  await Bun.sleep(900);
  check("A's no-speech notice is not shown inside B's composer", !(await page.exists(IN_COMPOSER)));
  check(
    "A's no-speech notice stays visible, away from any composer",
    await waitForText(page, "body", "No speech detected"),
  );
  check(
    "It offers no Try again that would record into the wrong place",
    !(await page.eval(
      `[...document.querySelectorAll(${js(NOTICE)} + " button")].some((button) => button.innerText.trim() === "Try again")`,
    )),
  );
  await ctx.shot("notice-follows-nobody");
};

const hangingSwitch = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const id = await newThread(ctx, "Dictation switches microphones");
  await openThread(ctx, id);
  await page.eval(`(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) =>
      constraints.audio?.deviceId?.exact === ${js(HEADSET.deviceId)} ? new Promise(() => {}) : open(constraints);
  })()`);
  await record(page);
  await page.click(PICKER);
  await page.waitForSelector(MENU, 5_000);
  await page.eval(
    `[...document.querySelectorAll('[role="menuitemradio"]')].find((item) => item.innerText.trim() === ${js(HEADSET.label)}).click()`,
  );
  check(
    "The pill says the microphone is switching while the new one opens",
    await waitForText(page, "[data-voice-status]", "Switching microphone"),
  );
  await page.click('[aria-label="Finish dictation"]');
  check(
    "Done finishes with what was heard, without waiting for the device that never opens",
    await page
      .waitFor(
        `document.querySelector(${js(COMPOSER)})?.innerText.includes(${js(DICTATED)}) === true`,
        5_000,
      )
      .then(
        () => true,
        () => false,
      ),
    await composerText(page),
  );
};

const noMicrophone = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await openThread(ctx, await newThread(ctx, "Dictation without a microphone"));
  await setVoice(page, 'voice.permission = "prompt";');
  await plug(page, []);
  await page.click(PICKER);
  await page.waitForSelector(MENU, 5_000);
  check(
    "With no microphone the menu says so",
    await waitForText(page, MENU, "No microphone connected"),
  );
  check(
    "It does not offer to allow access to a microphone that is not there",
    !(await page.eval(`document.querySelector(${js(MENU)}).innerText.includes("Allow access")`)),
  );
  await page.press("Escape");
};

const part = async (ctx: ScenarioContext, name: string, run: () => Promise<void>) => {
  try {
    await run();
  } catch (error) {
    ctx.check(`${name} ran to the end`, false, String(error).split("\n")[0]);
  }
};

const dictationThreads: Scenario = {
  id: 52,
  name: "Dictation stays with the thread it started in, and a live microphone is never hidden",
  run: async (ctx) => {
    await stubVoice(ctx.page);
    await part(ctx, "Enter, then switch thread", () => sendThenSwitch(ctx, true));
    await part(ctx, "Silent Enter, then switch thread", () => sendThenSwitch(ctx, false));
    await part(ctx, "Leaving the thread while recording", () => leaveWhileRecording(ctx));
    await part(ctx, "A notice after switching thread", () => noticeStaysWithComposer(ctx));
    await part(ctx, "Switching to a microphone that hangs", () => hangingSwitch(ctx));
    await part(ctx, "No microphone", () => noMicrophone(ctx));
  },
};

export const VOICE_THREAD_SCENARIOS: ReadonlyArray<Scenario> = [dictationThreads];
