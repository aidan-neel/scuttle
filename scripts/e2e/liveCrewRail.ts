import { js } from "./scenarioKit.ts";

export const RAIL = "[data-crew-rail]";
const SLOT = "[data-crew-rail-slot]";
const SEND_OR_STOP =
  'form button[aria-label="Send message"], form button[aria-label="Stop running turn"]';
const COMPOSER_FORM = "form:has([data-composer-input])";
const COLUMN = '[class*="@container/transcript"] > .max-w-composer';
const LEAD_FACE = "[data-lead-slot]:not([data-leaving])";

/** Lead faces out in the gutter, left of the reading column. */
const GUTTER_AVATARS = `[...document.querySelectorAll(${js(LEAD_FACE)})].filter((el) =>
  el.getBoundingClientRect().right <= document.querySelector(${js(COLUMN)}).getBoundingClientRect().left)`;
const ACTIVITY = `${RAIL} ol[aria-label="Activity"]`;
const FILTER = `${RAIL} [aria-label="Filter activity"] button`;
const CONTROLS = ["button", "input", "textarea", "select", '[role="button"]']
  .map((control) => `[class*="@container/panels"] > section ${control}`)
  .join(", ");

/**
 * Records, per frame for 700ms, how much of the rail shows inside the panels, the column's box
 * and seen opacity, and where each visible control in the conversation sits.
 */
export const SAMPLE_RAIL_OPENING = `(() => {
  window.__railWidths = [];
  window.__columnWidths = new Set();
  window.__columnLefts = [];
  window.__columnFrames = [];
  window.__controls = new Map();
  window.__panelsLeft = null;
  const seenOpacity = (el) => {
    let opacity = 1;
    for (let node = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity);
    return opacity;
  };
  const start = performance.now();
  const tick = () => {
    const now = performance.now();
    const rail = document.querySelector(${js(RAIL)});
    const panels = rail?.closest(${js(SLOT)})?.parentElement;
    if (rail && panels) {
      const r = rail.getBoundingClientRect();
      const s = panels.getBoundingClientRect();
      window.__railWidths.push([now, Math.max(0, Math.min(r.right, s.right) - Math.max(r.left, s.left))]);
    } else {
      window.__railWidths.push([now, 0]);
    }
    const column = document.querySelector(${js(COLUMN)});
    if (column) {
      const box = column.getBoundingClientRect();
      window.__columnWidths.add(Math.round(box.width));
      window.__columnLefts.push([now, box.left]);
      window.__panelsLeft ??= column.closest('[class*="@container/panels"]')?.getBoundingClientRect().left ?? null;
      window.__columnFrames.push([now, Math.round(box.width), seenOpacity(column)]);
    }
    for (const control of document.querySelectorAll(${js(CONTROLS)})) {
      const box = control.getBoundingClientRect();
      const shown = box.width > 0 && box.bottom > 0 && box.top < innerHeight && control.checkVisibility();
      if (!shown || control.closest('[aria-hidden="true"]') !== null) continue;
      const label = control.getAttribute("aria-label") || control.textContent.trim().slice(0, 30) || control.tagName;
      const seen = window.__controls.get(control) ?? { label, xs: [], ys: [] };
      seen.xs.push([now, box.left]);
      seen.ys.push([now, box.top]);
      window.__controls.set(control, seen);
    }
    if (now - start < 700) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const FRAME_MS = 1000 / 60;

const STEPS = `(samples) => samples.slice(1)
  .map(([t, v], i) => [Math.round(t - samples[i][0]), Math.round(v - samples[i][1])])
  .filter(([, move]) => move !== 0)`;

/**
 * The fastest move in [time, value] samples, in px per 60Hz frame of elapsed time, over two
 * frame intervals. Samples carry the time they were read, since a late frame under load moves
 * its content for the time it really took while rAF's timestamp still says one frame. A sample
 * can also land before or after Motion writes its frame, so one interval may hold two frames'
 * moves and the next none; two intervals cancel that, and a one-frame snap still shows at least
 * half of its jump.
 */
const MAX_RATE = `(samples) => Math.round(Math.max(0, ...samples.slice(2).map(([t, v], i) => {
  const [t0, v0] = samples[i];
  return (Math.abs(v - v0) * ${FRAME_MS}) / Math.max(2 * ${FRAME_MS}, t - t0);
})))`;

/** How the rail's visible width moved while it opened or closed. */
export const RAIL_SLIDE = `(() => {
  const samples = window.__railWidths ?? [];
  const widths = samples.map(([, width]) => Math.round(width));
  return {
    first: widths[0] ?? null,
    last: widths.at(-1) ?? null,
    maxRate: (${MAX_RATE})(samples),
    steps: (${STEPS})(samples),
  };
})()`;

export const RAIL_LAYOUT = `(() => {
  const rail = document.querySelector(${js(RAIL)});
  const avatars = ${GUTTER_AVATARS};
  const samples = window.__columnLefts ?? [];
  const lefts = samples.map(([, left]) => left);
  return {
    columnTravel: Math.round(Math.abs((lefts.at(-1) ?? 0) - (lefts[0] ?? 0))),
    columnMaxRate: (${MAX_RATE})(samples),
    columnSteps: (${STEPS})(samples),
    docked: rail !== null && getComputedStyle(rail.closest(${js(SLOT)})).position !== "absolute",
    columnWidths: [...(window.__columnWidths ?? [])],
    gutterAvatars: avatars.length,
    gutterRoom: Math.round(Math.min(...lefts) - (window.__panelsLeft ?? 0)),
  };
})()`;

/**
 * How the column's one-time rewrap read: each width change with the column's seen opacity on
 * that frame, and every control that moved faster than one rate on either axis.
 */
export const RAIL_REWRAP = `((limit) => {
  const frames = window.__columnFrames ?? [];
  const rewraps = frames.slice(1)
    .filter(([, width], i) => width !== frames[i][1])
    .map(([, width, opacity]) => ({ width, opacity: Math.round(opacity * 100) / 100 }));
  const jumps = [...(window.__controls ?? new Map()).values()].flatMap(({ label, xs, ys }) =>
    [["x", xs], ["y", ys]]
      .map(([axis, samples]) => ({ label, axis, rate: (${MAX_RATE})(samples) }))
      .filter(({ rate }) => rate > limit));
  return { rewraps, jumps, controls: window.__controls?.size ?? 0 };
})`;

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
  const avatars = ${GUTTER_AVATARS}.map((el) => el.getBoundingClientRect());
  return {
    columnRight: Math.round(column.right),
    columnWidth: Math.round(column.width),
    railLeft: Math.round(rail.left),
    railWidth: Math.round(rail.width),
    cut,
    avatarsOnScreen: avatars.length > 0 && avatars.every((r) => r.left >= panels.left),
  };
})()`;

/**
 * Whether the rail's own words fit: the header summary and a worker's pending request show
 * whole, with no ellipsis or clamp cutting them, and a worker list cut by its scroller fades out.
 */
export const RAIL_TEXT_FIT = `(() => {
  const rail = document.querySelector(${js(RAIL)});
  if (!rail) return null;
  const cut = (el) => {
    const style = getComputedStyle(el);
    const clips = style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none";
    return clips && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  };
  const cutText = (root) =>
    root ? [...root.querySelectorAll("*")].filter(cut).map((el) => el.textContent.trim()) : [];
  const summary = rail.querySelector("[data-crew-summary]");
  const asking = [...rail.querySelectorAll("li")].find((li) => li.innerText.includes("Needs your OK"));
  const list = rail.querySelector('ul[aria-label="Workers"]')?.parentElement;
  const overflows = Boolean(list && list.scrollHeight > list.clientHeight + 1);
  const mask = list ? getComputedStyle(list).maskImage : "none";
  return {
    summary: summary?.textContent ?? null,
    summaryCut: summary ? cut(summary) || summary.scrollWidth > summary.clientWidth + 1 : null,
    asking: asking?.innerText.split("\\n").slice(0, 4) ?? null,
    askingCut: cutText(asking),
    listOverflows: overflows,
    listFades: !overflows || (list.scrollTop + list.clientHeight < list.scrollHeight - 1 && mask.includes("gradient")),
  };
})()`;
