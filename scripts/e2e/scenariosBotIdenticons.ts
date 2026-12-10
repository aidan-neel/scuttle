import type { Page } from "./cdpDriver.ts";
import {
  createAgent,
  threadStatus,
  waitForIdle,
  waitForRunning,
  waitForThread,
} from "./fixtures.ts";
import { openProfileDialog } from "./agentRemovalUi.ts";
import { asRecord, records } from "./json.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";
const ROW_IDENTICON = (name: string) =>
  `[...document.querySelectorAll('section[aria-labelledby="agents-heading"] li button')].find((row) => row.textContent.includes(${js(name)}))?.querySelector(".bot-identicon")`;
const SIDEBAR_IDENTICON = 'section[aria-labelledby="agents-heading"] .bot-identicon';
const HEADER_IDENTICON = `document.querySelector("main header:has(h2) .bot-identicon")`;
const DIALOG = '[role="dialog"]';

interface ShowcaseBot {
  readonly name: string;
  readonly shape: string;
  readonly color: string;
  readonly prompt: string | null;
  readonly sidebarMood: string;
}

const SHOWCASE: ReadonlyArray<ShowcaseBot> = [
  { name: "Ivy Idle", shape: "orb", color: "blue", prompt: null, sidebarMood: "idle" },
  {
    name: "Pip Ponders",
    shape: "cloud",
    color: "violet",
    prompt: "Ponder [slow:120]",
    sidebarMood: "streaming",
  },
  {
    name: "Bolt Builds",
    shape: "burst",
    color: "orange",
    prompt: "Build [shell:120]",
    sidebarMood: "working",
  },
  {
    name: "Ask Ada",
    shape: "heart",
    color: "pink",
    prompt: "Ask first [permission]",
    sidebarMood: "waiting",
  },
  { name: "Oops Otto", shape: "hex", color: "red", prompt: "Break [fail]", sidebarMood: "error" },
  {
    name: "Nap Nori",
    shape: "bean",
    color: "teal",
    prompt: "Nap [slow:120]",
    sidebarMood: "streaming",
  },
];

const moodOf = (page: Page, selector: string) =>
  page.eval(`${selector}?.dataset.mood ?? null`) as Promise<string | null>;

const partTransform = (page: Page, selector: string, part: string) =>
  page.eval(`(() => {
    const figure = ${selector}?.querySelector(${js(part)});
    return figure === undefined || figure === null ? null : getComputedStyle(figure).transform;
  })()`) as Promise<string | null>;

const sampleTransforms = async (
  page: Page,
  selector: string,
  part = ".bi-figure",
  everyMs = 90,
) => {
  const samples = new Set<string>();
  for (let index = 0; index < 8; index += 1) {
    samples.add(String(await partTransform(page, selector, part)));
    await Bun.sleep(everyMs);
  }
  return samples;
};

const RESTING = '.bot-identicon:is([data-mood="idle"], [data-mood="sleeping"]):not([data-beat])';
const BEATING = ".bot-identicon[data-beat]";

const restingLoops = (page: Page, mood: string) =>
  page.eval(`(() => {
    const bots = [...document.querySelectorAll(${js(RESTING)})];
    return {
      resting: bots.filter((bot) => bot.dataset.mood === ${js(mood)}).length,
      running: bots.flatMap((bot) =>
        bot
          .getAnimations({ subtree: true })
          .filter((animation) => animation.playState === "running")
          .map((animation) => bot.dataset.mood + ":" + animation.animationName),
      ),
    };
  })()`) as Promise<{ readonly resting: number; readonly running: ReadonlyArray<string> }>;

const stillWhileResting = ({
  resting,
  running,
}: {
  readonly resting: number;
  readonly running: ReadonlyArray<string>;
}) => resting > 0 && running.length === 0;

const otherLoops = (page: Page) =>
  page.eval(`document
    .getAnimations()
    .filter((animation) => animation.playState === "running" && animation.effect.getTiming().iterations === Infinity)
    .filter((animation) => animation.effect.target?.closest?.(".bot-identicon") === null)
    .map((animation) => (animation.animationName ?? "transition") + " on " + animation.effect.target?.tagName)`) as Promise<
    ReadonlyArray<string>
  >;

const idleBeat = (page: Page) =>
  page.eval(`(() => {
    const beating = [...document.querySelectorAll(${js(BEATING)})];
    const bot = beating[0];
    return {
      count: beating.length,
      beat: bot?.dataset.beat ?? null,
      mood: bot?.dataset.mood ?? null,
      animations: (bot?.getAnimations({ subtree: true }) ?? []).map((animation) => ({
        name: animation.animationName,
        iterations: animation.effect.getTiming().iterations,
      })),
    };
  })()`) as Promise<{
    readonly count: number;
    readonly beat: string | null;
    readonly mood: string | null;
    readonly animations: ReadonlyArray<{ readonly name: string; readonly iterations: number }>;
  }>;

const checkIdleBeats = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.moveAway();
  const focused = await page.eval("document.hasFocus()");
  const resting = await restingLoops(page, "idle");
  check("Resting idle bots run no animations between beats", stillWhileResting(resting), {
    resting,
  });
  const loops = await otherLoops(page);
  check("Nothing outside the bot identicons loops forever", loops.length === 0, { loops });
  const fired = await succeeds(
    page.waitFor(`document.querySelector(${js(BEATING)}) !== null`, 16_000, 30),
  );
  const beat = await idleBeat(page);
  check(
    "The shared scheduler gives one idle bot an occasional beat",
    fired && beat.count === 1 && beat.mood === "idle",
    { beat, focused },
  );
  check(
    "The idle beat plays once and never loops",
    beat.animations.length > 0 && beat.animations.every((animation) => animation.iterations === 1),
    { beat },
  );
  await ctx.shot("idle-beat");
  const cleared = await succeeds(
    page.waitFor(`document.querySelector(${js(BEATING)}) === null`, 3_000, 30),
  );
  await Bun.sleep(100);
  const after = await restingLoops(page, "idle");
  check(
    "The beat ends and the bot rests again with no running animation",
    cleared && stillWhileResting(after),
    { after },
  );
};

const setTheme = async (ctx: ScenarioContext, theme: string) => {
  await ctx.page.eval(
    `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: ${js(theme)} }))`,
  );
};

const startStates = async (ctx: ScenarioContext) => {
  const ids = new Map<string, { readonly agentId: string; readonly threadId: string }>();
  for (const bot of SHOWCASE) {
    const { agentId, primaryThreadId } = await createAgent(ctx.h, ctx.fx, bot.name, {
      runtime: "local",
      avatar: { shape: bot.shape, color: bot.color },
    });
    ids.set(bot.name, { agentId, threadId: primaryThreadId });
    if (bot.sidebarMood === "waiting") {
      await ctx.h.apiOk("PATCH", `/api/threads/${primaryThreadId}`, {
        runtimeMode: "approval-required",
      });
    }
    if (bot.prompt !== null) {
      await ctx.h.apiOk("POST", `/api/agents/${agentId}/turns`, { prompt: bot.prompt });
    }
  }
  return ids;
};

const checkSidebarMoods = async (ctx: ScenarioContext) => {
  for (const bot of SHOWCASE) {
    const settled = await succeeds(
      ctx.page.waitFor(
        `${ROW_IDENTICON(bot.name)}?.dataset.mood === ${js(bot.sidebarMood)}`,
        20_000,
      ),
    );
    ctx.check(`${bot.name} shows the ${bot.sidebarMood} identicon in the sidebar`, settled, {
      mood: await moodOf(ctx.page, ROW_IDENTICON(bot.name)),
    });
  }
};

const checkHeaderMood = async (ctx: ScenarioContext, agentId: string, mood: string) => {
  await ctx.page.goto(ctx.url(`/bots/${agentId}`));
  const shown = await succeeds(
    ctx.page.waitFor(`${HEADER_IDENTICON}?.dataset.mood === ${js(mood)}`, 20_000),
  );
  ctx.check(`The bot header shows the ${mood} identicon`, shown, {
    mood: await moodOf(ctx.page, HEADER_IDENTICON),
  });
  await Bun.sleep(300);
  await ctx.shot(`header-${mood}`);
};

const openCreateBot = async (ctx: ScenarioContext) => {
  await ctx.page.click('[aria-label="New bot"]');
  await ctx.page.waitForSelector('[aria-label="Bot shape"]', 5_000);
  await Bun.sleep(700);
};

const pickRadio = async (ctx: ScenarioContext, group: string, label: string) => {
  await ctx.page.click(`${DIALOG} [aria-label=${js(group)}] [aria-label=${js(label)}]`);
  await Bun.sleep(250);
};

const createBotWithPicker = async (ctx: ScenarioContext) => {
  const { page, check, h } = ctx;
  await openCreateBot(ctx);
  check(
    "Create Bot offers 13 shapes and 12 colors",
    (await page.count(`${DIALOG} [role="radio"]`)) === 25,
  );
  await ctx.shot("create-bot-obsidian");

  await pickRadio(ctx, "Bot shape", "Clover");
  await pickRadio(ctx, "Bot color", "Green");
  const preview = `document.querySelector('${DIALOG} .bot-identicon[role="img"]')`;
  check(
    "The preview follows the picked shape and color",
    (await page.eval(`${preview}?.dataset.shape + ":" + ${preview}?.dataset.color`)) ===
      "clover:green",
  );
  const heart = `${DIALOG} [aria-label="Bot shape"] [aria-label="Heart"]`;
  await page.hover(heart);
  await Bun.sleep(180);
  const hoverMotion = await page.eval(
    `(document.querySelector(${js(`${heart} .bi-figure`)})?.getAnimations() ?? []).map((animation) => animation.animationName)`,
  );
  check(
    "Hovering an idle bot still wiggles it",
    Array.isArray(hoverMotion) && hoverMotion.includes("bi-wiggle"),
    { hoverMotion },
  );
  await ctx.shot("create-bot-hover-wiggle");

  await page.focus('[aria-label="Bot name"]');
  await page.type("Clover Crafter");
  const create = await page.pick(`${DIALOG} button`, { text: "Create Bot" });
  if (create === null) throw new Error("Create Bot button not found");
  await page.click(create);
  await page.waitForGone(DIALOG, 10_000);
  const created = records(await h.apiOk("GET", "/api/agents"), "agents").find(
    (agent) => agent.name === "Clover Crafter",
  );
  check(
    "The created bot keeps the picked avatar",
    js(created?.avatar) === js({ shape: "clover", color: "green" }),
    {
      avatar: created?.avatar,
    },
  );
};

const sampleMoods = async (page: Page, selector: string) => {
  const moods: Array<string | null> = [];
  for (let index = 0; index < 40; index += 1) {
    const mood = await moodOf(page, selector);
    if (moods.at(-1) !== mood) moods.push(mood);
    await Bun.sleep(50);
  }
  return moods;
};

const editBotWithPicker = async (ctx: ScenarioContext, agentId: string) => {
  const { page, check, h } = ctx;
  await page.goto(ctx.url(`/bots/${agentId}`));
  await openProfileDialog(page, "Ivy Idle");
  await pickRadio(ctx, "Bot shape", "Puff");
  await pickRadio(ctx, "Bot color", "Yellow");
  await ctx.shot("edit-bot-obsidian");
  const save = await page.pick(`${DIALOG} button`, { text: "Save" });
  if (save === null) throw new Error("The bot profile has no Save button");
  await page.click(save);
  await page.waitForGone(DIALOG, 10_000);
  const saved = asRecord(await h.apiOk("GET", `/api/agents/${agentId}`), "detail");
  check(
    "Saving the profile keeps the edited avatar",
    js(asRecord(saved.agent, "agent").avatar) === js({ shape: "puff", color: "yellow" }),
    { avatar: asRecord(saved.agent, "agent").avatar },
  );
  const recolored = await succeeds(
    page.waitFor(`${ROW_IDENTICON("Ivy Idle")}?.dataset.color === "yellow"`, 5_000),
  );
  check("The sidebar row redraws with the edited avatar", recolored);
};

const openBotFromSidebar = async (ctx: ScenarioContext, name: string, mood: string) => {
  await ctx.page.eval(`${ROW_IDENTICON(name)}?.closest("button")?.click()`);
  await ctx.page.moveAway();
  await ctx.page.waitFor(`${HEADER_IDENTICON}?.dataset.mood === ${js(mood)}`, 20_000);
};

const captureLiveMotion = async (ctx: ScenarioContext) => {
  const { page, h, check } = ctx;
  await openBotFromSidebar(ctx, "Pip Ponders", "streaming");
  await openBotFromSidebar(ctx, "Ivy Idle", "idle");
  const hop = await createAgent(h, ctx.fx, "Hop Hooray", {
    runtime: "local",
    avatar: { shape: "delta", color: "green" },
  });
  await page.waitFor(`${ROW_IDENTICON("Hop Hooray")} !== undefined`, 10_000);
  await h.apiOk("POST", `/api/agents/${hop.agentId}/turns`, { prompt: "Quick win [slow:1]" });
  await page.waitFor(`${ROW_IDENTICON("Hop Hooray")}?.dataset.mood === "happy"`, 15_000, 30);
  const sidebarMoods = await page.eval(
    `[...document.querySelectorAll(${js(SIDEBAR_IDENTICON)})].map((bot) => bot.dataset.mood)`,
  );
  const tabMoods = await page.eval(`(() => {
    const tabs = [...document.querySelectorAll("main header:not(:has(h2)) .bot-identicon")];
    const moodOf = (name) => tabs.find((bot) => bot.parentElement.textContent.startsWith(name))?.dataset.mood ?? null;
    return { pip: moodOf("Pip Ponders"), ivy: moodOf("Ivy Idle") };
  })()`);
  for (let frame = 1; frame <= 4; frame += 1) {
    const started = Date.now();
    await ctx.shot(`live-motion-frame-${frame}`);
    await Bun.sleep(Math.max(0, 200 - (Date.now() - started)));
  }
  const shown = new Set(Array.isArray(sidebarMoods) ? sidebarMoods : []);
  check(
    "The proof frames show working, streaming, waiting, happy, error and idle bots",
    ["working", "streaming", "waiting", "happy", "error", "idle"].every((mood) => shown.has(mood)),
    { sidebarMoods },
  );
  check("Bot tabs follow live mood", js(tabMoods) === js({ pip: "streaming", ivy: "idle" }), {
    tabMoods,
  });
};

const botIdenticons: Scenario = {
  id: 58,
  name: "Bot identicons follow live bot state and the Create Bot picker saves a shape and color",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    await page.resize(1440, 900);
    await page.goto(ctx.url("/"));
    await setTheme(ctx, "obsidian");
    const ids = await startStates(ctx);
    const nap = ids.get("Nap Nori");
    const ask = ids.get("Ask Ada");
    const oops = ids.get("Oops Otto");
    const pip = ids.get("Pip Ponders");
    if (nap === undefined || ask === undefined || oops === undefined || pip === undefined) {
      throw new Error("Showcase bots were not created");
    }
    await waitForRunning(h, nap.threadId);
    await waitForThread(h, ask.threadId, (detail) => threadStatus(detail) === "needs-input");
    await waitForThread(h, oops.threadId, (detail) => threadStatus(detail) === "error");

    await page.goto(ctx.url("/"));
    await page.waitForSelector(SIDEBAR_IDENTICON, 20_000);
    await checkSidebarMoods(ctx);
    await ctx.shot("sidebar-states");
    await Bun.sleep(240);
    await ctx.shot("sidebar-states-mid-animation");

    const working = await sampleTransforms(page, ROW_IDENTICON("Bolt Builds"), ".bi-figure", 450);
    check("The working identicon visibly hops", working.size >= 3, { frames: [...working] });
    await checkIdleBeats(ctx);
    await captureLiveMotion(ctx);

    await page.goto(ctx.url(`/bots/${nap.agentId}`));
    await page.waitFor(`${HEADER_IDENTICON}?.dataset.mood === "streaming"`, 20_000);
    await h.apiOk("POST", `/api/threads/${nap.threadId}/interrupt`);
    const napMoods = await sampleMoods(page, ROW_IDENTICON("Nap Nori"));
    check("Stopping a run never celebrates", !napMoods.includes("happy"), { moods: napMoods });
    check("A stopped bot dozes off in the sidebar", napMoods.at(-1) === "sleeping", {
      moods: napMoods,
    });
    await waitForIdle(h, nap.threadId);
    await Bun.sleep(1_800);
    const dozing = await restingLoops(page, "sleeping");
    check("A sleeping bot settles into a still pose", stillWhileResting(dozing), { dozing });

    await checkHeaderMood(ctx, pip.agentId, "streaming");
    const bobbing = await sampleTransforms(page, HEADER_IDENTICON, ".bi-gaze");
    check("The streaming bot header's eyes visibly glow", bobbing.size >= 3, {
      frames: [...bobbing],
    });
    await ctx.shot("header-streaming-mid-animation");
    await checkHeaderMood(ctx, nap.agentId, "sleeping");
    await checkHeaderMood(ctx, oops.agentId, "error");
    await checkHeaderMood(ctx, ask.agentId, "waiting");

    await page.goto(ctx.url("/"));
    await page.waitForSelector(SIDEBAR_IDENTICON, 20_000);
    const { agentId: joyId, primaryThreadId: joyThread } = await createAgent(
      h,
      ctx.fx,
      "Joy Jumps",
      {
        runtime: "local",
        avatar: { shape: "sparkle", color: "yellow" },
      },
    );
    await h.apiOk("POST", `/api/agents/${joyId}/turns`, { prompt: "Quick win [slow:3]" });
    await waitForRunning(h, joyThread);
    const celebrated = await succeeds(
      page.waitFor(`${ROW_IDENTICON("Joy Jumps")}?.dataset.mood === "happy"`, 15_000, 30),
    );
    check("A bot that finishes a run celebrates with a happy identicon", celebrated);
    await ctx.shot("sidebar-happy");
    const settled = await succeeds(
      page.waitFor(`${ROW_IDENTICON("Joy Jumps")}?.dataset.mood === "idle"`, 6_000),
    );
    check("The celebration settles back to idle", settled);

    await createBotWithPicker(ctx);
    await editBotWithPicker(ctx, ids.get("Ivy Idle")?.agentId ?? "");

    await setTheme(ctx, "daylight");
    await page.goto(ctx.url("/"));
    await page.waitForSelector(SIDEBAR_IDENTICON, 20_000);
    await ctx.shot("sidebar-states-daylight");
    await openCreateBot(ctx);
    await pickRadio(ctx, "Bot color", "White");
    await ctx.shot("create-bot-daylight");
    await page.press("Escape");
  },
};

export const BOT_IDENTICON_SCENARIOS: ReadonlyArray<Scenario> = [botIdenticons];
