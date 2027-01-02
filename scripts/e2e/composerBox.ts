import { COMPOSER, type ScenarioContext, within } from "./scenarioKit.ts";
import { MIC, PICKER } from "./voiceKit.ts";

const FORM = `form:has(${COMPOSER})`;
const SEND = '[aria-label="Send message"]';
const HOME_TRAY = `${FORM} [data-composer-tray]`;
const ROW_HEIGHT_PX = 44;
const CONTROL_BOXES = `[...document.querySelectorAll("[data-composer] button")]
  .filter((button) => button.checkVisibility({ visibilityProperty: true }))
  .map((button) => button.getBoundingClientRect().height + "px " + getComputedStyle(button).borderRadius)`;

/** Daylight draws the composer's hairline as an inset shadow, so only visible outer layers count. */
const castsShadow = (boxShadow: string) =>
  boxShadow
    .split(/,(?![^(]*\))/)
    .some(
      (layer) =>
        layer.trim() !== "none" && !layer.includes("inset") && !/rgba\(0, 0, 0, 0\)/.test(layer),
    );

/** A new thread gives the draft its own room, with every control in a tray along the bottom. */
export const checkHomeBox = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const [form, input, tray, send] = await Promise.all([
    page.rect(FORM),
    page.rect(COMPOSER),
    page.rect(HOME_TRAY),
    page.rect(SEND),
  ]);
  check(
    "New thread: the composer is two rows, taller than a thread's",
    form !== null && form.height >= ROW_HEIGHT_PX * 2 && form.height <= ROW_HEIGHT_PX * 3,
    form,
  );
  check(
    "New thread: the tray sits under the draft, inside the same surface",
    form !== null &&
      input !== null &&
      tray !== null &&
      tray.y >= input.y + input.height - 1 &&
      tray.y + tray.height <= form.y + form.height,
    { form, input, tray },
  );
  check(
    "New thread: Send ends the tray",
    tray !== null &&
      send !== null &&
      send.y >= tray.y - 1 &&
      send.x + send.width >= tray.x + tray.width - 12,
    { tray, send },
  );
  await checkComposerControls(ctx, "New thread");
};

export const checkThreadBox = async (ctx: ScenarioContext, where: string) => {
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
  await checkComposerControls(ctx, where);
};

const checkComposerControls = async (ctx: ScenarioContext, where: string) => {
  const { page, check } = ctx;
  const send = await page.rect(SEND);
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
  const shadow = edge["box-shadow"] ?? "";
  check(
    `${where}: one 1px inset ring, no second border and no drop shadow`,
    edge["border-top-width"] === "0px" &&
      edge["padding-top"] === "0px" &&
      shadow.split("0px 0px 0px 1px inset").length === 2 &&
      !castsShadow(shadow),
    edge,
  );
};
