import type { Page } from "./cdpDriver.ts";
import { createAgent, threadStatus, waitForRunning, waitForThread } from "./fixtures.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";
const ROW = (name: string) =>
  `[...document.querySelectorAll('section[aria-labelledby="agents-heading"] li button')].find((row) => row.textContent.includes(${js(name)}))`;
const HEADER_FACE = `document.querySelector("main header:has(h2) .bot-identicon")`;
const LEAD_FACE = `document.querySelector("[data-reading-column] [data-lead-slot]:not([data-leaving])")`;
/** WCAG AA for the status words in the sidebar row. */
const MIN_LABEL_CONTRAST = 4.5;

interface LiveBot {
  readonly name: string;
  readonly shape: string;
  readonly color: string;
  readonly prompt: string | null;
  readonly mood: string;
  readonly status: string | null;
  readonly cue: string | null;
}

const BOTS: ReadonlyArray<LiveBot> = [
  {
    name: "Ivy Idle",
    shape: "orb",
    color: "blue",
    prompt: null,
    mood: "idle",
    status: null,
    cue: null,
  },
  {
    name: "Wren Writes",
    shape: "cloud",
    color: "violet",
    prompt: "Draft the notes [slow:120]",
    mood: "streaming",
    status: "busy",
    cue: null,
  },
  {
    name: "Tully Tools",
    shape: "burst",
    color: "orange",
    prompt: "Run the suite [shell:120]",
    mood: "working",
    status: "busy",
    cue: null,
  },
  {
    name: "Ada Asks",
    shape: "heart",
    color: "pink",
    prompt: "Ask first [permission]",
    mood: "waiting",
    status: "attention",
    cue: "attention",
  },
  {
    name: "Otto Oops",
    shape: "hex",
    color: "red",
    prompt: "Break it [fail]",
    mood: "error",
    status: "danger",
    cue: "danger",
  },
];

/**
 * Wraps `WebSocket` so the scenario can drop Scuttle's own socket and hold reconnects off, the way
 * a server outage does, without failed requests or console noise. Vite's socket is left alone.
 */
const SOCKET_SWITCH = `(() => {
  const Native = window.WebSocket;
  const open = new Set();
  const ours = (url) => new URL(String(url), location.href).pathname === "/ws";
  let blocked = false;
  window.__scuttleSocket = {
    drop: () => {
      blocked = true;
      for (const socket of open) socket.close();
    },
    restore: () => {
      blocked = false;
    },
  };
  window.WebSocket = class extends Native {
    constructor(url, protocols) {
      if (blocked && ours(url)) {
        const fake = new EventTarget();
        Object.assign(fake, { readyState: 3, send: () => undefined, close: () => undefined });
        setTimeout(() => fake.dispatchEvent(new Event("close")), 0);
        return fake;
      }
      super(url, protocols);
      if (ours(url)) {
        open.add(this);
        this.addEventListener("close", () => open.delete(this));
      }
    }
  };
})()`;

const ROW_STATE = (name: string) => `(() => {
  const row = ${ROW(name)};
  const face = row?.querySelector(".bot-identicon");
  return {
    mood: face?.dataset.mood ?? null,
    status: row?.querySelector("[data-row-status]")?.dataset.rowStatus ?? null,
    cue: row?.querySelector("[data-bot-cue]")?.dataset.botCue ?? null,
  };
})()`;

type RowState = {
  readonly mood: string | null;
  readonly status: string | null;
  readonly cue: string | null;
};

const rowState = (page: Page, name: string) => page.eval(ROW_STATE(name)) as Promise<RowState>;

const waitForRow = (page: Page, name: string, mood: string, timeoutMs = 20_000) =>
  succeeds(
    page.waitFor(
      `${ROW(name)}?.querySelector(".bot-identicon")?.dataset.mood === ${js(mood)}`,
      timeoutMs,
      30,
    ),
  );

/** Paints each CSS colour on a canvas to read it back as sRGB, so oklch tokens compare too. */
const LABEL_CONTRAST = (name: string) => `(() => {
  const row = ${ROW(name)};
  const label = row?.querySelector("[data-row-status]");
  if (!label) return null;
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (color) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const lum = ([r, g, b]) => {
    const ch = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  let node = row;
  let bg = "rgba(0, 0, 0, 0)";
  while (node && (bg === "rgba(0, 0, 0, 0)" || bg === "transparent")) {
    bg = getComputedStyle(node).backgroundColor;
    node = node.parentElement;
  }
  const [a, b] = [lum(rgb(getComputedStyle(label).color)), lum(rgb(bg))].sort((x, y) => y - x);
  return { ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100, color: getComputedStyle(label).color, bg };
})()`;

const BADGE_FIT = (name: string) => `(() => {
  const row = ${ROW(name)};
  const dot = row?.querySelector("[data-bot-cue]")?.getBoundingClientRect();
  const face = row?.querySelector(".bot-identicon")?.getBoundingClientRect();
  const title = row?.querySelector(".text-body")?.getBoundingClientRect();
  const box = row?.getBoundingClientRect();
  if (!dot || !face || !title || !box) return null;
  return {
    insideRow: dot.left >= box.left && dot.right <= box.right && dot.top >= box.top && dot.bottom <= box.bottom,
    clearOfName: dot.right <= title.left,
    onFaceCorner: dot.right >= face.right && dot.bottom >= face.bottom && dot.left < face.right,
  };
})()`;

const BADGE_COLOR = (name: string) =>
  `getComputedStyle(${ROW(name)}?.querySelector("[data-bot-cue]") ?? document.body).backgroundColor`;

const RUNNING_LOOPS = `[...document.querySelectorAll(".bot-identicon")].flatMap((bot) =>
  bot.getAnimations({ subtree: true }).filter((a) => a.playState === "running").map((a) => a.animationName))`;

const setTheme = (page: Page, theme: string) =>
  page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: ${js(theme)} }))`);

const startBots = async (ctx: ScenarioContext) => {
  const ids = new Map<string, { readonly agentId: string; readonly threadId: string }>();
  for (const bot of BOTS) {
    const { agentId, primaryThreadId } = await createAgent(ctx.h, ctx.fx, bot.name, {
      runtime: "local",
      avatar: { shape: bot.shape, color: bot.color },
    });
    ids.set(bot.name, { agentId, threadId: primaryThreadId });
    if (bot.mood === "waiting") {
      await ctx.h.apiOk("PATCH", `/api/threads/${primaryThreadId}`, {
        runtimeMode: "approval-required",
      });
    }
    if (bot.prompt !== null)
      await ctx.h.apiOk("POST", `/api/agents/${agentId}/turns`, { prompt: bot.prompt });
  }
  return ids;
};

const checkRows = async (ctx: ScenarioContext, theme: string) => {
  for (const bot of BOTS) {
    const reached = await waitForRow(ctx.page, bot.name, bot.mood);
    const state = await rowState(ctx.page, bot.name);
    ctx.check(
      `${theme}: ${bot.name} reads ${bot.mood} with its own status words and badge`,
      reached && state.status === bot.status && state.cue === bot.cue,
      state,
    );
    if (bot.status === null) continue;
    const contrast = (await ctx.page.eval(LABEL_CONTRAST(bot.name))) as { ratio: number } | null;
    ctx.check(
      `${theme}: ${bot.name}'s status words reach ${MIN_LABEL_CONTRAST}:1 on the sidebar`,
      contrast !== null && contrast.ratio >= MIN_LABEL_CONTRAST,
      contrast,
    );
  }
  for (const name of ["Ada Asks", "Otto Oops"]) {
    const fit = (await ctx.page.eval(BADGE_FIT(name))) as Record<string, boolean> | null;
    ctx.check(
      `${theme}: ${name}'s badge sits on the face's corner, inside the row and clear of the name`,
      fit !== null && Object.values(fit).every(Boolean),
      fit,
    );
  }
  const colors = [
    await ctx.page.eval(BADGE_COLOR("Ada Asks")),
    await ctx.page.eval(BADGE_COLOR("Otto Oops")),
  ];
  ctx.check(
    `${theme}: needs-you and error badges are different colours`,
    colors[0] !== colors[1],
    colors,
  );
};

const checkGroundedLead = async (ctx: ScenarioContext, agentId: string) => {
  const { page } = ctx;
  await page.goto(ctx.url(`/bots/${agentId}`));
  await page.waitFor(`${HEADER_FACE}?.dataset.mood === "working"`, 20_000);
  const leadShown = await succeeds(page.waitFor(`${LEAD_FACE} !== null`, 15_000));
  await page.moveAway();
  await Bun.sleep(400);
  const spots = new Set<string>();
  for (let index = 0; index < 12; index += 1) {
    spots.add(
      String(
        await page.eval(`(() => {
          const r = ${LEAD_FACE}?.getBoundingClientRect();
          return r ? [Math.round(r.left * 10), Math.round(r.top * 10), Math.round(r.width * 10)].join(",") : "none";
        })()`),
      ),
    );
    await Bun.sleep(120);
  }
  ctx.check(
    "The Lead's face stays in its grounded spot while it works: 0px of travel",
    leadShown && spots.size === 1 && !spots.has("none"),
    [...spots],
  );
  ctx.check(
    "The working Lead face wears the focused tool-running eyes",
    (await page.eval(`${LEAD_FACE}?.querySelector(".bot-identicon")?.dataset.mood`)) === "working",
  );
  await ctx.shot("conversation-tool-running");
};

const checkDone = async (ctx: ScenarioContext) => {
  const { page, h } = ctx;
  const done = await createAgent(h, ctx.fx, "Dot Done", {
    runtime: "local",
    avatar: { shape: "delta", color: "green" },
  });
  await page.waitFor(`${ROW("Dot Done")} !== undefined`, 10_000);
  await h.apiOk("POST", `/api/agents/${done.agentId}/turns`, { prompt: "Quick win [slow:2]" });
  await waitForRunning(h, done.primaryThreadId);
  const celebrated = await waitForRow(page, "Dot Done", "happy", 15_000);
  const state = await rowState(page, "Dot Done");
  ctx.check(
    "A bot that just finished shows a done face, a Done label and a green badge",
    celebrated && state.status === "done" && state.cue === "done",
    state,
  );
  await ctx.shot("sidebar-done");
  ctx.check(
    "The done face settles back to idle",
    await waitForRow(page, "Dot Done", "idle", 6_000),
  );
};

const checkOffline = async (ctx: ScenarioContext, theme: string) => {
  const { page } = ctx;
  await page.eval("window.__scuttleSocket.drop()");
  const offline = await succeeds(
    page.waitFor(
      `[...document.querySelectorAll('section[aria-labelledby="agents-heading"] .bot-identicon')].every((bot) => bot.dataset.mood === "offline")`,
      10_000,
    ),
  );
  const state = await rowState(page, "Ivy Idle");
  ctx.check(
    `${theme}: losing the server dims every bot to an offline face with an Offline label and ring`,
    offline && state.status === "offline" && state.cue === "offline",
    state,
  );
  await Bun.sleep(400);
  await ctx.shot(`sidebar-offline-${theme}`);
  await page.eval("window.__scuttleSocket.restore()");
  ctx.check(
    `${theme}: bots come back online once the server answers`,
    await waitForRow(page, "Ivy Idle", "idle", 15_000),
  );
};

const botStates: Scenario = {
  id: 92,
  name: "Every bot state reads at a glance in the sidebar and conversation, in Obsidian and Daylight",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    await page.addInitScript(SOCKET_SWITCH);
    await page.resize(1440, 900);
    await page.goto(ctx.url("/"));
    await setTheme(page, "obsidian");
    const ids = await startBots(ctx);
    const ada = ids.get("Ada Asks");
    const otto = ids.get("Otto Oops");
    const tully = ids.get("Tully Tools");
    if (ada === undefined || otto === undefined || tully === undefined)
      throw new Error("Bots were not created");
    await waitForThread(h, ada.threadId, (detail) => threadStatus(detail) === "needs-input");
    await waitForThread(h, otto.threadId, (detail) => threadStatus(detail) === "error");

    await page.goto(ctx.url("/"));
    await page.moveAway();
    await checkRows(ctx, "Obsidian");
    await Bun.sleep(300);
    await ctx.shot("sidebar-states-obsidian");
    await checkDone(ctx);
    await checkOffline(ctx, "obsidian");

    await checkGroundedLead(ctx, tully.agentId);
    await page.goto(ctx.url(`/bots/${ada.agentId}`));
    await page.waitFor(`${HEADER_FACE}?.dataset.mood === "waiting"`, 20_000);
    await Bun.sleep(400);
    await ctx.shot("conversation-needs-approval");
    await page.goto(ctx.url(`/bots/${otto.agentId}`));
    await page.waitFor(`${HEADER_FACE}?.dataset.mood === "error"`, 20_000);
    await Bun.sleep(400);
    await ctx.shot("conversation-error");

    await setTheme(page, "daylight");
    await page.goto(ctx.url("/"));
    await page.moveAway();
    await checkRows(ctx, "Daylight");
    await Bun.sleep(300);
    await ctx.shot("sidebar-states-daylight");
    await checkOffline(ctx, "daylight");

    await page.emulateReducedMotion(true);
    await page.goto(ctx.url("/"));
    await waitForRow(page, "Tully Tools", "working");
    await Bun.sleep(300);
    const loops = await page.eval(RUNNING_LOOPS);
    check(
      "Reduced motion stills every face but keeps each state's pose",
      Array.isArray(loops) && loops.length === 0,
      { loops },
    );
    await ctx.shot("sidebar-reduced-motion-daylight");
    await page.emulateReducedMotion(false);
  },
};

export const BOT_STATE_SCENARIOS: ReadonlyArray<Scenario> = [botStates];
