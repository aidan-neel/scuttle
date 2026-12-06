import { asRecord } from "./json.ts";
import type { ScenarioContext } from "./scenarioKit.ts";

/** Reads the handoff line once per frame, after every rAF callback of that frame has run. */
export const SAMPLE_HANDOFF = `(() => {
  const state = { frames: 0, leaving: 0, widths: [], rows: {}, running: true };
  const read = () => {
    const line = [...document.querySelectorAll("[data-crew-handoff]")].at(-1);
    if (!line) return;
    state.frames += 1;
    const button = line.querySelector(":scope > button");
    if (button?.querySelector("[data-leaving]")) state.leaving += 1;
    const box = button?.querySelector(".inline-grid");
    if (box) state.widths.push(Math.round(box.getBoundingClientRect().width * 10) / 10);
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

const RINGED_ROWS = `[...document.querySelectorAll('[data-crew-handoff] [aria-label="Workers"] .bi-body')].map((body) => getComputedStyle(body).stroke)`;

const numbers = (value: unknown) => (Array.isArray(value) ? value.map(Number) : []);

/** Checks how the open roster took a new worker and how the "Handed off to" label changed. */
export const checkHandoffMotion = async (ctx: ScenarioContext, joinedHref: string) => {
  const result = asRecord(await ctx.page.eval("window.__handoffSample.stop()"), "handoff");
  const rows = asRecord(result.rows, "handoff.rows");
  const joined = (Array.isArray(rows[joinedHref]) ? rows[joinedHref] : []).map(numbers);
  const final = joined.at(-1)?.[0] ?? 0;
  const [firstHeight = 0, firstOpacity = 1] = joined[0] ?? [];
  const between = joined.filter(([height = 0]) => height > 0.5 && height < final - 0.5).length;
  const widths = numbers(result.widths);
  const resizing = widths.filter((width, index) => index > 0 && width !== widths[index - 1]).length;
  ctx.note(`HANDOFF ${JSON.stringify({ joined, widths, leaving: result.leaving })}`);
  ctx.check(
    "A worker joining the open roster grows in over several frames instead of popping in",
    final > 0 && (firstHeight < final * 0.5 || firstOpacity < 0.5) && between >= 3,
    joined.slice(0, 8),
  );
  ctx.check(
    `The "Handed off to" label crossfades and eases its width to the new words`,
    Number(result.leaving) >= 3 && resizing >= 3,
    { leaving: result.leaving, widths },
  );
  const strokes = await ctx.page.eval(RINGED_ROWS);
  ctx.check(
    "Roster faces are ringed like the handoff stack",
    Array.isArray(strokes) && strokes.length > 0 && strokes.every((stroke) => stroke !== "none"),
    strokes,
  );
};
