import type { Page } from "./cdpDriver.ts";
import { js, type ScenarioContext } from "./scenarioKit.ts";
import { MENU, NOTICE, opened, PICKER, waitForText } from "./voiceKit.ts";
import { HEADSET, YETI } from "./voiceStubs.ts";

const openMenu = async (page: Page) => {
  await page.click(PICKER);
  await page.waitForSelector(MENU, 5_000);
  await Bun.sleep(300);
};

const clickItem = (label: string) =>
  `[...document.querySelectorAll('[role="menuitemradio"]')].find((item) => item.innerText.trim() === ${js(label)}).click();`;

/** Both disconnects land inside a switch, which no real device can be made to do on time. */
export const disconnectsWhileSwitching = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await openMenu(page);
  await page.eval(`(async () => {
    const old = [...window.__voice.live].find((track) => track.__device === "yeti");
    ${clickItem(HEADSET.label)}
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

  await openMenu(page);
  await page.eval(`(() => {
    const load = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = async function (...args) {
      AudioWorklet.prototype.addModule = load;
      await load.apply(this, args);
      window.__voice.plug(${js([HEADSET])});
    };
    ${clickItem(YETI.label)}
  })()`);
  check(
    "A microphone unplugged while it opens falls back and says so",
    await waitForText(page, NOTICE, `${YETI.label} isn’t available`),
  );
  check(
    "Recording continues on the one that is left",
    (await opened(page)).endsWith("yeti,headset") &&
      (await page.eval("window.__voice.live.size")) === 1,
    await opened(page),
  );
};
