import { js } from "./scenarioKit.ts";

export const RAIL = "[data-crew-rail]";
const COLUMN = '[class*="@container/transcript"] > .max-w-composer';
const GUTTER_AVATAR = '[class*="@max-[54.5rem]/transcript:hidden"]';
const ACTIVITY = `${RAIL} ol[aria-label="Activity"]`;
const FILTER = `${RAIL} [aria-label="Filter activity"] button`;

/** Records the rail slot's width and the transcript column's widths for 700ms. */
export const SAMPLE_RAIL_OPENING = `(() => {
  window.__railWidths = [];
  window.__columnWidths = new Set();
  const start = performance.now();
  const tick = () => {
    const rail = document.querySelector(${js(RAIL)});
    if (rail) window.__railWidths.push(rail.parentElement.getBoundingClientRect().width);
    const column = document.querySelector(${js(COLUMN)});
    if (column) window.__columnWidths.add(Math.round(column.getBoundingClientRect().width));
    if (performance.now() - start < 700) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

export const RAIL_LAYOUT = `(() => {
  const rail = document.querySelector(${js(RAIL)});
  const avatars = [...document.querySelectorAll(${js(GUTTER_AVATAR)})];
  return {
    docked: rail !== null && getComputedStyle(rail.parentElement).position !== "absolute",
    columnWidths: [...(window.__columnWidths ?? [])],
    gutterAvatars: avatars.filter((el) => getComputedStyle(el).display !== "none").length,
  };
})()`;

/** Visits each Activity filter and reports what the list did on the way. */
export const SWITCH_FILTERS = `(async () => {
  const list = document.querySelector(${js(ACTIVITY)});
  const button = (label) =>
    [...document.querySelectorAll(${js(FILTER)})].find((b) => b.textContent.startsWith(label));
  const frames = (n) =>
    new Promise((resolve) => {
      const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
      step();
    });
  const visit = async (label) => {
    const before = [...list.querySelectorAll("li")].map((li) => ({ li, width: li.offsetWidth }));
    button(label).click();
    await frames(2);
    const leaving = before.filter(({ li }) => Number(getComputedStyle(li).opacity) < 1);
    const steady = leaving.every(({ li, width }) => Math.abs(li.offsetWidth - width) <= 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const count = Number(button(label).lastElementChild.textContent);
    return { label, leaving: leaving.length, steady, rows: list.querySelectorAll("li").length, count };
  };
  const steps = [await visit("Needs me"), await visit("Workers"), await visit("All")];
  return { kept: list.isConnected && document.querySelector(${js(ACTIVITY)}) === list, steps };
})()`;
