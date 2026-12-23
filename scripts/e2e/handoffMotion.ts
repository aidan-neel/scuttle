import { asRecord } from "./json.ts";
import { CREW_ROW_REM, remToPx, type ScenarioContext, within } from "./scenarioKit.ts";

/** Reads the crew row once per frame, after every rAF callback of that frame has run. */
export const SAMPLE_HANDOFF = `(() => {
  const state = { frames: 0, heights: [], rows: {}, running: true };
  const read = () => {
    const line = [...document.querySelectorAll("[data-crew-row]")].at(-1);
    if (!line) return;
    state.frames += 1;
    const header = line.firstElementChild;
    if (header) state.heights.push(Math.round(header.getBoundingClientRect().height * 10) / 10);
    for (const row of line.querySelectorAll('[aria-label="Workers"] > li')) {
      const id = row.querySelector("a")?.getAttribute("href") ?? "?";
      const rect = row.getBoundingClientRect();
      (state.rows[id] ??= []).push([Math.round(rect.height * 10) / 10, Math.round(Number(getComputedStyle(row).opacity) * 100) / 100]);
    }
  };
  const channel = new MessageChannel();
  channel.port1.onmessage = read;
  const tick = () => {
    if (!state.running) return;
    channel.port2.postMessage(null);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__handoffSample = { stop: () => { state.running = false; return state; } };
})()`;

const FACE_BORDERS = `[...document.querySelectorAll('[data-crew-row] [data-crew-worker] :is(.bot-identicon, span[aria-hidden]:has(> svg))')].map((face) => getComputedStyle(face).borderTopWidth)`;

const numbers = (value: unknown) => (Array.isArray(value) ? value.map(Number) : []);

/** Checks how the open roster took a new worker while the crew row's header held its height. */
export const checkHandoffMotion = async (ctx: ScenarioContext, joinedHref: string) => {
  const result = asRecord(await ctx.page.eval("window.__handoffSample.stop()"), "handoff");
  const rows = asRecord(result.rows, "handoff.rows");
  const joined = (Array.isArray(rows[joinedHref]) ? rows[joinedHref] : []).map(numbers);
  const final = joined.at(-1)?.[0] ?? 0;
  const [firstHeight = 0, firstOpacity = 1] = joined[0] ?? [];
  const between = joined.filter(([height = 0]) => height > 0.5 && height < final - 0.5).length;
  const heights = numbers(result.heights);
  ctx.note(`HANDOFF ${JSON.stringify({ joined, heights: [...new Set(heights)] })}`);
  ctx.check(
    "A worker joining the open roster grows in over several frames instead of popping in",
    final > 0 && (firstHeight < final * 0.5 || firstOpacity < 0.5) && between >= 3,
    joined.slice(0, 8),
  );
  const rowHeight = await remToPx(ctx.page, CREW_ROW_REM);
  ctx.check(
    "The crew row's header stays one row tall while its words change",
    heights.length > 0 && heights.every((height) => within(height, rowHeight, 0.5)),
    { heights: [...new Set(heights)], rowHeight },
  );
  const borders = await ctx.page.eval(FACE_BORDERS);
  ctx.check(
    "Roster faces are borderless",
    Array.isArray(borders) && borders.length > 0 && borders.every((width) => width === "0px"),
    borders,
  );
};
