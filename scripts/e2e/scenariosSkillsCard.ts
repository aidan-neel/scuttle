import { Database } from "bun:sqlite";
import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { COMPOSER, js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const CARD = 'section[aria-label="Skills"]';
const RAIL_VIEWPORTS = [
  { width: 1440, height: 940 },
  { width: 1280, height: 800 },
  { width: 800, height: 900 },
] as const;
const NARROW = { width: 390, height: 844 } as const;
const DRAFT_LINES = 14;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface Layout {
  readonly card: Box | null;
  readonly cardInRail: boolean;
  readonly cardInCanvas: boolean;
  readonly footer: Box | null;
  readonly rail: Box | null;
  readonly composer: Box | null;
}

type Viewport = (typeof RAIL_VIEWPORTS)[number] | typeof NARROW;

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
    const card = document.querySelector(${js(CARD)});
    const footer = document.querySelector('[aria-label="Sync your environments: sign in"]')
      ?? document.querySelector('[aria-label^="Account"]');
    return {
      card: box(card),
      cardInRail: card?.closest("[data-sidebar-rail]") != null,
      cardInCanvas: card?.closest("[data-workspace-canvas]") != null,
      footer: box(footer),
      rail: box(document.querySelector("[data-sidebar-rail]")),
      composer: box(document.querySelector(${js(`form:has(${COMPOSER})`)})),
    };
  })()`) as Promise<Layout>;

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const settledLayout = async (ctx: ScenarioContext): Promise<Layout> => {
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

const sizeOf = ({ width, height }: Viewport) => `${width}×${height}`;

const openAt = async (ctx: ScenarioContext, viewport: Viewport, path: string) => {
  await ctx.page.resize(viewport.width, viewport.height);
  await ctx.page.goto(ctx.url(path));
  await ctx.page.waitForSelector(COMPOSER, 30_000);
};

const checkInRail = (ctx: ScenarioContext, label: string, layout: Layout) => {
  const { card, footer, rail, composer } = layout;
  ctx.check(`${label}: card is on screen`, card !== null, layout);
  ctx.check(`${label}: card lives in the sidebar, not the canvas`, layout.cardInRail, layout);
  ctx.check(
    `${label}: card sits inside the sidebar rail`,
    card != null && rail != null && card.left >= rail.left && card.right <= rail.right,
    { card, rail },
  );
  ctx.check(
    `${label}: card sits directly above the sync prompt or account row`,
    card != null && footer != null && card.bottom <= footer.top && footer.top - card.bottom <= 12,
    { card, footer },
  );
  if (card != null && composer != null) {
    ctx.check(`${label}: card does not intersect the composer`, !overlaps(card, composer), {
      card,
      composer,
    });
  }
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

const checkPage = async (ctx: ScenarioContext, viewport: Viewport, name: string, path: string) => {
  const label = `${sizeOf(viewport)} ${name}`;
  const shot = `${name}-${viewport.width}x${viewport.height}`;
  await openAt(ctx, viewport, path);
  await ctx.page.waitForSelector(CARD, 10_000);
  checkInRail(ctx, label, await settledLayout(ctx));
  await ctx.shot(shot);
  if (name === "home") return;

  await typeTallDraft(ctx);
  checkInRail(ctx, `${label} with a ${DRAFT_LINES}-line draft`, await settledLayout(ctx));
  await clearDraft(ctx);
};

const checkNarrow = async (ctx: ScenarioContext, path: string) => {
  await openAt(ctx, NARROW, path);
  const layout = await settledLayout(ctx);
  ctx.check(`${sizeOf(NARROW)} ${path}: card never floats over the canvas`, !layout.cardInCanvas, {
    layout,
  });
};

const checkSettings = async (ctx: ScenarioContext) => {
  await ctx.page.resize(1440, 940);
  await ctx.page.goto(ctx.url("/settings/general"));
  await ctx.page.waitForSelector('[aria-label="Close settings"]', 30_000);
  await Bun.sleep(400);
  const shown = await ctx.page.eval(`document.querySelector(${js(CARD)}) !== null`);
  ctx.check("Settings hides the skills card", shown === false, shown);
};

const skillsCardInSidebar: Scenario = {
  id: 63,
  name: "Skills card sits in the sidebar footer and never covers the composer",
  run: async (ctx) => {
    const { h, fx } = ctx;
    const threadId = await createThread(h, fx, "Card clearance check");
    await waitForIdle(h, threadId);
    const { agentId } = await createAgent(h, fx, "Card Bot");
    reopenSkillsPrompt(h.dbPath);
    try {
      for (const viewport of RAIL_VIEWPORTS) {
        await checkPage(ctx, viewport, "home", "/");
        await checkPage(ctx, viewport, "thread", `/threads/${threadId}`);
        await checkPage(ctx, viewport, "bot", `/bots/${agentId}`);
      }
      await checkNarrow(ctx, "/");
      await checkNarrow(ctx, `/threads/${threadId}`);
      await checkSettings(ctx);
    } finally {
      await h.apiOk("PATCH", "/api/skill-settings", { optInPromptResolved: true });
    }
  },
};

export const SKILLS_CARD_SCENARIOS: ReadonlyArray<Scenario> = [skillsCardInSidebar];
