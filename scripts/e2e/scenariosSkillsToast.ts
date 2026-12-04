import { Database } from "bun:sqlite";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import {
  COMPOSER,
  js,
  navigateClient,
  type Scenario,
  type ScenarioContext,
} from "./scenarioKit.ts";

const TOAST = 'section[aria-label="Skills"]';
const VIEWPORTS = [
  { width: 1440, height: 940 },
  { width: 1280, height: 800 },
] as const;
const DRAFT_LINES = 14;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

type Layout = Readonly<Record<string, Box | null>>;

const reopenSkillsPrompt = (dbPath: string) => {
  const db = new Database(dbPath);
  try {
    db.run("DELETE FROM scuttle_meta WHERE key = 'skills.opt_in_prompt_resolved'");
  } finally {
    db.close();
  }
};

const measure = (ctx: ScenarioContext) =>
  ctx.page.eval(`(() => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
    };
    const form = document.querySelector(${js(`form:has(${COMPOSER})`)});
    const tray = document.querySelector("[data-composer-tray]");
    const buttons = [...(form?.querySelectorAll("button") ?? []), ...(tray?.querySelectorAll("button") ?? [])];
    return {
      toast: box(document.querySelector(${js(TOAST)})),
      composer: box(form),
      drawer: box(tray),
      send: box(document.querySelector('[aria-label="Send message"]')),
      mic: box(document.querySelector('[aria-label="Dictate"]')),
      modelChip: box(buttons.find((button) => /fake|claude/i.test(button.textContent ?? ""))),
    };
  })()`) as Promise<Layout>;

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const settledLayout = async (ctx: ScenarioContext): Promise<Layout> => {
  await ctx.page.waitForSelector(TOAST, 10_000);
  let previous = JSON.stringify(await measure(ctx));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await Bun.sleep(150);
    const layout = await measure(ctx);
    const current = JSON.stringify(layout);
    if (current === previous) return layout;
    previous = current;
  }
  return measure(ctx);
};

const checkClear = (ctx: ScenarioContext, label: string, layout: Layout) => {
  const { toast, ...controls } = layout;
  ctx.check(`${label}: toast is on screen`, toast !== null, layout);
  for (const [name, rect] of Object.entries(controls)) {
    ctx.check(`${label}: ${name} is on screen`, rect !== null, layout);
    if (toast == null || rect == null) continue;
    ctx.check(`${label}: toast does not intersect the ${name}`, !overlaps(toast, rect), {
      toast,
      [name]: rect,
    });
  }
  ctx.note(`${label}: toast ${JSON.stringify(toast)}`);
};

const typeTallDraft = async (ctx: ScenarioContext) => {
  await ctx.page.click(COMPOSER);
  for (let line = 1; line <= DRAFT_LINES; line += 1) {
    await ctx.page.type(`Draft line ${line}`);
    if (line < DRAFT_LINES) await ctx.page.press("Enter", ["Shift"]);
  }
  await Bun.sleep(300);
};

const clearDraft = async (ctx: ScenarioContext) => {
  await ctx.page.click(COMPOSER);
  await ctx.page.press("a", ["Control"]);
  await ctx.page.press("Backspace");
};

type Viewport = (typeof VIEWPORTS)[number];

const sizeOf = ({ width, height }: Viewport) => `${width}×${height}`;

const openAt = async (ctx: ScenarioContext, viewport: Viewport, path: string) => {
  await ctx.page.resize(viewport.width, viewport.height);
  await ctx.page.goto(ctx.url(path));
  await ctx.page.waitForSelector(COMPOSER, 30_000);
  return settledLayout(ctx);
};

const checkHome = async (ctx: ScenarioContext, viewport: Viewport) => {
  const label = `${sizeOf(viewport)} home`;
  await openAt(ctx, viewport, "/");
  await navigateClient(ctx.page, "/");
  const layout = await settledLayout(ctx);
  checkClear(ctx, label, layout);
  const inset = layout.toast && {
    right: viewport.width - layout.toast.right,
    bottom: viewport.height - layout.toast.bottom,
  };
  ctx.check(
    `${label}: toast keeps the 20px corner inset`,
    inset?.right === 20 && inset.bottom === 20,
    inset,
  );
  await ctx.shot(`home-${viewport.width}x${viewport.height}`);
};

const checkDocked = async (
  ctx: ScenarioContext,
  viewport: Viewport,
  name: string,
  path: string,
) => {
  const label = `${sizeOf(viewport)} ${name}`;
  const shot = `${name}-${viewport.width}x${viewport.height}`;
  checkClear(ctx, label, await openAt(ctx, viewport, path));
  await ctx.shot(shot);
  await typeTallDraft(ctx);
  checkClear(ctx, `${label} with a ${DRAFT_LINES}-line draft`, await settledLayout(ctx));
  await ctx.shot(`${shot}-tall-draft`);
  await clearDraft(ctx);
};

const skillsToastClearOfComposer: Scenario = {
  id: 63,
  name: "Skills toast sits bottom-right without covering the composer",
  run: async (ctx) => {
    const { h, fx } = ctx;
    const threadId = await createThread(h, fx, "Toast clearance check");
    await waitForIdle(h, threadId);
    const { agentId } = await createAgent(h, fx, "Toast Bot");
    reopenSkillsPrompt(h.dbPath);
    try {
      for (const viewport of VIEWPORTS) await checkHome(ctx, viewport);
      for (const viewport of VIEWPORTS) {
        await checkDocked(ctx, viewport, "thread", `/threads/${threadId}`);
        await checkDocked(ctx, viewport, "bot", `/bots/${agentId}`);
      }
    } finally {
      await h.apiOk("PATCH", "/api/skill-settings", { optInPromptResolved: true });
    }
  },
};

export const SKILLS_TOAST_SCENARIOS: ReadonlyArray<Scenario> = [skillsToastClearOfComposer];
