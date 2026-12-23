import type { Page } from "./cdpDriver.ts";
import { js } from "./scenarioKit.ts";

export const MIC = '[aria-label="Dictate"]';
export const FINISH = '[aria-label="Finish dictation"]';
export const PICKER = '[aria-label^="Microphone:"]';
export const NOTICE = "[data-voice-notice]";
export const MENU = '[role="menu"]';

export const textOf = async (page: Page, selector: string) =>
  String(await page.eval(`document.querySelector(${js(selector)})?.innerText ?? ""`));

export const waitForText = (page: Page, selector: string, text: string) =>
  page
    .waitFor(
      `document.querySelector(${js(selector)})?.textContent.includes(${js(text)}) === true`,
      8_000,
    )
    .then(
      () => true,
      () => false,
    );

export const setVoice = (page: Page, script: string) =>
  page.eval(`(() => { const voice = window.__voice; ${script} })()`);

export const plug = (page: Page, devices: ReadonlyArray<unknown>) =>
  setVoice(page, `voice.plug(${js(devices)});`);

export const opened = async (page: Page) => String(await page.eval("window.__voice.opened.join()"));

export const record = async (page: Page) => {
  await page.click(MIC);
  await page.waitForSelector(FINISH, 8_000);
  await Bun.sleep(700);
};

export const dictate = async (page: Page) => {
  await record(page);
  await page.click(FINISH);
};
