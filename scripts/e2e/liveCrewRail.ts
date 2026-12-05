import { js } from "./scenarioKit.ts";

export const RAIL = "[data-crew-rail]";
const SLOT = "[data-crew-rail-slot]";
const SEND_OR_STOP =
  'form button[aria-label="Send message"], form button[aria-label="Stop running turn"]';
const COMPOSER_FORM = "form:has([data-composer-input])";
const COLUMN = '[class*="@container/transcript"] > .max-w-composer';
const GUTTER_AVATAR = '[class*="@max-[54.5rem]/transcript:hidden"]';
const ACTIVITY = `${RAIL} ol[aria-label="Activity"]`;
const FILTER = `${RAIL} [aria-label="Filter activity"] button`;

/** Records how much of the rail shows inside the panels and the transcript column's box for 700ms. */
export const SAMPLE_RAIL_OPENING = `(() => {
  window.__railWidths = [];
  window.__columnWidths = new Set();
  window.__columnLefts = [];
  window.__panelsLeft = null;
  const start = performance.now();
  const tick = () => {
    const rail = document.querySelector(${js(RAIL)});
    const panels = rail?.closest(${js(SLOT)})?.parentElement;
    if (rail && panels) {
      const r = rail.getBoundingClientRect();
      const s = panels.getBoundingClientRect();
      window.__railWidths.push(Math.max(0, Math.min(r.right, s.right) - Math.max(r.left, s.left)));
    }
    const column = document.querySelector(${js(COLUMN)});
    if (column) {
      const box = column.getBoundingClientRect();
      window.__columnWidths.add(Math.round(box.width));
      window.__columnLefts.push(box.left);
      window.__panelsLeft ??= column.closest('[class*="@container/panels"]')?.getBoundingClientRect().left ?? null;
    }
    if (performance.now() - start < 700) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

export const RAIL_LAYOUT = `(() => {
  const rail = document.querySelector(${js(RAIL)});
  const avatars = [...document.querySelectorAll(${js(GUTTER_AVATAR)})];
  const lefts = window.__columnLefts ?? [];
  const steps = lefts.slice(1).map((left, i) => Math.abs(left - lefts[i]));
  return {
    columnTravel: Math.round(Math.abs((lefts.at(-1) ?? 0) - (lefts[0] ?? 0))),
    columnMaxStep: Math.round(Math.max(0, ...steps)),
    docked: rail !== null && getComputedStyle(rail.closest(${js(SLOT)})).position !== "absolute",
    columnWidths: [...(window.__columnWidths ?? [])],
    gutterAvatars: avatars.filter((el) => getComputedStyle(el).display !== "none").length,
    gutterRoom: Math.round(Math.min(...lefts) - (window.__panelsLeft ?? 0)),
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

/** Whether the rail stays off the composer, above it or beside it, and Send/Stop is under its centre. */
export const COMPOSER_CLEAR = `(() => {
  const rail = document.querySelector(${js(RAIL)})?.getBoundingClientRect();
  const form = document.querySelector(${js(COMPOSER_FORM)})?.getBoundingClientRect();
  const button = document.querySelector(${js(SEND_OR_STOP)});
  const box = button?.getBoundingClientRect();
  const hit = box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return {
    railBottom: rail ? Math.round(rail.bottom) : null,
    composerTop: form ? Math.round(form.top) : null,
    railLeft: rail ? Math.round(rail.left) : null,
    composerRight: form ? Math.round(form.right) : null,
    clear: Boolean(rail && form && (rail.bottom <= form.top || rail.left >= form.right)),
    sendOrStop: button?.getAttribute("aria-label") ?? null,
    clickable: Boolean(hit && button.contains(hit)),
  };
})()`;

/** Controls in the conversation whose centre sits under the open rail but can still take focus. */
export const COVERED_TABBABLE = `(() => {
  const slot = document.querySelector(${js(SLOT)});
  const rail = document.querySelector(${js(RAIL)})?.getBoundingClientRect();
  const section = slot?.parentElement?.querySelector(":scope > section");
  if (!rail || !section) return null;
  const focusable = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
  return [...section.querySelectorAll(focusable)]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      return r.width > 0 && x > rail.left && x < rail.right && y > rail.top && y < rail.bottom;
    })
    .filter((el) => el.closest("[inert]") === null)
    .map((el) => el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 30));
})()`;

/** Puts a button in the conversation where the open rail covers it, for the inert checks. */
export const PLACE_COVERED_PROBE = `(() => {
  const section = document.querySelector(${js(SLOT)})?.parentElement?.querySelector(":scope > section");
  const probe = document.createElement("button");
  probe.type = "button";
  probe.dataset.coveredProbe = "";
  probe.textContent = "probe";
  probe.style.cssText = "position:absolute;right:40px;top:160px;z-index:0";
  section?.append(probe);
  return section !== undefined && section !== null;
})()`;

export const COVERED_PROBE_INERT = `(document.querySelector("[data-covered-probe]")?.hasAttribute("inert") ?? null)`;

/** Whether the open rail hides any part of the reading column, the user's bubbles, or ask cards. */
export const RAIL_CLEARANCE = `(() => {
  const rail = document.querySelector(${js(RAIL)})?.getBoundingClientRect();
  const panels = document.querySelector(${js(SLOT)})?.parentElement?.getBoundingClientRect();
  const column = document.querySelector(${js(COLUMN)})?.getBoundingClientRect();
  if (!rail || !panels || !column) return null;
  const read = '[data-user-bubble], [data-crew-ask], [data-bot-tail], ${COMPOSER_FORM}';
  const cut = [...document.querySelectorAll(read)]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.right > rail.left && r.bottom > rail.top && r.top < rail.bottom)
    .map((r) => Math.round(r.right - rail.left));
  const avatars = [...document.querySelectorAll(${js(GUTTER_AVATAR)})]
    .filter((el) => getComputedStyle(el).display !== "none")
    .map((el) => el.getBoundingClientRect());
  return {
    columnRight: Math.round(column.right),
    columnWidth: Math.round(column.width),
    railLeft: Math.round(rail.left),
    railWidth: Math.round(rail.width),
    cut,
    avatarsOnScreen: avatars.length > 0 && avatars.every((r) => r.left >= panels.left),
  };
})()`;
