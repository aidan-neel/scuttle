import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import { js, type ScenarioContext } from "./scenarioKit.ts";
import { beginTransition, endTransition, type TransitionReport } from "./transitionProbe.ts";

/** spring.smooth from apps/web/src/lib/motion.ts, solved the way motion turns a visual duration into physics. */
const SMOOTH = { visualDuration: 0.24, bounce: 0.08 };
const root = (2 * Math.PI) / (SMOOTH.visualDuration * 1.2);
const STIFFNESS = root * root;
const DAMPING = 2 * Math.min(1, Math.max(0.05, 1 - SMOOTH.bounce)) * root;

const PAGE_KIT = `
  const column = document.querySelector(${js(`${TRANSCRIPT_SCROLLER} > .max-w-composer`)});
  const scroller = document.querySelector(${js(TRANSCRIPT_SCROLLER)});
  const at = (ms, step) => setTimeout(step, ms);
  const box = (text, top) => {
    const holder = document.createElement("div");
    holder.dataset.txHolder = "";
    holder.style.cssText = "position: relative; height: 0;";
    const el = document.createElement("div");
    el.dataset.txCalibrate = "";
    el.textContent = text;
    el.style.cssText = "position: absolute; left: 0; top: " + top + "px; width: 300px; height: 40px; background: gray;";
    holder.append(el);
    column.append(holder);
    return el;
  };
  const springTo = (el, distance) => {
    const w0 = Math.sqrt(${STIFFNESS});
    const zeta = ${DAMPING} / (2 * w0);
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const start = performance.now();
    const step = () => {
      const t = (performance.now() - start) / 1000;
      const left = Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
      el.style.transform = "translateY(" + distance * (1 - left) + "px)";
      if (t < 0.6) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
`;

interface Case {
  readonly name: string;
  readonly setup?: string;
  readonly act: string;
  readonly cleanup?: string;
  readonly passes: (report: TransitionReport) => boolean;
}

const mine = (items: ReadonlyArray<string>) =>
  items.filter((item) => item.startsWith("calibration"));
const clean = (r: TransitionReport) =>
  [r.pops, r.swaps, r.fast, r.blinks, r.reversals].every((items) => mine(items).length === 0);
const page = (body: string) => `(() => {${PAGE_KIT}${body}})()`;

const MOTION_CASES: ReadonlyArray<Case> = [
  {
    name: "a hard pop in, pop out, text swap, snap, width step in a long frame and blink are all flagged",
    act: `
      const el = box("Calibration words", -220);
      at(300, () => { el.textContent = "Other text entirely"; });
      at(600, () => { el.style.transform = "translateY(120px)"; });
      at(750, () => {
        el.style.width = "142px";
        const until = performance.now() + 80;
        while (performance.now() < until) {}
      });
      at(900, () => { el.style.opacity = "0"; });
      at(1000, () => { el.style.opacity = "1"; });
      at(1400, () => el.parentElement.remove());
    `,
    passes: (r) =>
      mine(r.pops).some((p) => p.includes("popped in")) &&
      mine(r.pops).some((p) => p.includes("popped out")) &&
      mine(r.swaps).length > 0 &&
      mine(r.fast).some((f) => f.startsWith("calibration y")) &&
      mine(r.fast).some((f) => f.startsWith("calibration width")) &&
      mine(r.blinks).length > 0,
  },
  {
    name: "the same changes animated over 200-400ms with spring.smooth and a crossfaded width step pass",
    act: `
      const el = box("Calibration words", -220);
      el.style.opacity = "0";
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.transition = "opacity 200ms ease-out";
        el.style.opacity = "1";
      }));
      at(600, () => springTo(el, 120));
      at(1000, () => {
        el.style.transition = "none";
        el.style.opacity = "0.6";
        el.style.width = "142px";
        requestAnimationFrame(() => requestAnimationFrame(() => {
          el.style.transition = "opacity 150ms ease-out";
          el.style.opacity = "1";
        }));
      });
      at(1400, () => { el.style.transition = "opacity 200ms ease-out"; el.style.opacity = "0"; });
      at(1750, () => el.parentElement.remove());
    `,
    passes: clean,
  },
  {
    name: "a clock tick is not a word swap, a status change is",
    setup: `
      box("Working · ", -220).append(Object.assign(document.createElement("span"), { textContent: "59s" }));
      box("", -160).append(Object.assign(document.createElement("span"), { textContent: "17s" }));
    `,
    act: `
      const [tick, status] = document.querySelectorAll("[data-tx-calibrate] > span");
      at(200, () => { tick.textContent = "1m 00s"; });
      at(400, () => { status.textContent = "Done · 17s"; });
    `,
    cleanup: `document.querySelectorAll("[data-tx-holder]").forEach((el) => el.remove());`,
    passes: (r) =>
      mine(r.swaps).some((s) => s.includes("Done · 17s")) &&
      !mine(r.swaps).some((s) => s.includes("1m 00s")),
  },
];

const SPACER = `
  const spacer = document.createElement("div");
  spacer.dataset.txSpacer = "";
  spacer.style.height = "1400px";
  column.prepend(spacer);
  scroller.scrollTop = scroller.scrollHeight;
`;

const SCROLL_CASES: ReadonlyArray<Case> = [
  {
    name: "a collapse above that the scroll cancels is not a move",
    setup: SPACER,
    act: `
      const spacer = document.querySelector("[data-tx-spacer]");
      const anchor = document.querySelector("article[data-turn-id]");
      at(200, () => {
        const before = anchor.getBoundingClientRect().top;
        spacer.style.height = "1240px";
        scroller.scrollTop += anchor.getBoundingClientRect().top - before;
      });
    `,
    passes: (r) => r.fast.length === 0,
  },
  {
    name: "a scroll snap that shoves the visible lines is flagged",
    act: `
      at(200, () => {
        scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }));
        scroller.scrollTop -= 120;
      });
    `,
    cleanup: `
      document.querySelector("[data-tx-spacer]")?.remove();
      scroller.scrollTop = scroller.scrollHeight;
    `,
    passes: (r) => r.fast.some((f) => /^(turn|reply|reply line|prompt bubble) y:/.test(f)),
  },
];

const REDUCED_CASES: ReadonlyArray<Case> = [
  {
    name: "a row that steps once settles once",
    act: `
      const el = box("Calibration words", -220);
      at(300, () => { el.style.transform = "translateY(36px)"; });
      at(1000, () => el.parentElement.remove());
    `,
    passes: (r) => mine(r.reversals).length === 0,
  },
  {
    name: "a row that steps there and back is flagged",
    act: `
      const el = box("Calibration words", -220);
      at(300, () => { el.style.transform = "translateY(36px)"; });
      at(500, () => { el.style.transform = "none"; });
      at(1000, () => el.parentElement.remove());
    `,
    passes: (r) => mine(r.reversals).some((item) => item.startsWith("calibration y")),
  },
];

const runCase = async (ctx: ScenarioContext, item: Case, label: string) => {
  if (item.setup !== undefined) await ctx.page.eval(page(item.setup));
  await Bun.sleep(400);
  await beginTransition(ctx.page);
  await ctx.page.eval(page(item.act));
  await Bun.sleep(2_000);
  const report = await endTransition(ctx.page);
  if (item.cleanup !== undefined) await ctx.page.eval(page(item.cleanup));
  await Bun.sleep(400);
  ctx.note(`CALIBRATION ${item.name} ${JSON.stringify(report)}`);
  ctx.check(`${label}: ${item.name}`, item.passes(report), {
    pops: report.pops,
    swaps: report.swaps,
    fast: report.fast,
    blinks: report.blinks,
    reversals: report.reversals,
  });
};

/**
 * Proves each rule on known input before the matrix trusts it: every case that must be flagged
 * is, and every case built the way the app should animate passes.
 */
export const calibrate = async (ctx: ScenarioContext, reduced: boolean) => {
  const cases = reduced ? REDUCED_CASES : [...MOTION_CASES, ...SCROLL_CASES];
  const label = reduced ? "Reduced motion probe calibration" : "Probe calibration";
  for (const item of cases) await runCase(ctx, item, label);
};
