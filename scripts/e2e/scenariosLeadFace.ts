import { createAgent, waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import {
  COMPOSER,
  js,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";
const NEWEST_ARTICLE = `[...document.querySelectorAll("article[data-turn-id]")].at(-1)`;
const STILL_PX = 0.5;
const GUTTER_X_PX = -36;

/**
 * Samples every Lead face on every animation frame: its x from the reading column's left edge, its
 * y from the top of its own turn, and its opacity. Stopping returns, per turn, how far the face
 * moved, plus the frames on which no face was lit after one had been.
 */
const START_SAMPLER = `(() => {
  const seen = { frames: 0, phases: new Set(), turns: new Map(), xs: [], dark: 0, lit: false, run: true };
  const sample = () => {
    if (!seen.run) return;
    const column = document.querySelector("[data-reading-column]");
    const faces = column ? [...column.querySelectorAll("[data-lead-slot]")] : [];
    const newest = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
    const row = newest?.querySelector("[data-work-row]")?.dataset.workRow ?? "none";
    const words = newest?.querySelector(".response-prose")?.textContent.trim().length ?? 0;
    seen.phases.add(row === "working" ? "working" : words > 0 && newest.hasAttribute("data-turn-live") ? "streaming" : row);
    let brightest = 0;
    for (const face of faces) {
      const turn = face.closest("article[data-turn-id]");
      const at = face.getBoundingClientRect();
      const x = at.left - column.getBoundingClientRect().left;
      const y = at.top - turn.getBoundingClientRect().top;
      const id = turn.dataset.turnId;
      const track = seen.turns.get(id) ?? { minX: x, maxX: x, minY: y, maxY: y, frames: 0 };
      seen.turns.set(id, {
        minX: Math.min(track.minX, x), maxX: Math.max(track.maxX, x),
        minY: Math.min(track.minY, y), maxY: Math.max(track.maxY, y), frames: track.frames + 1,
      });
      seen.xs.push(x);
      let shown = 1;
      for (let node = face; node !== null; node = node.parentElement) shown *= Number(getComputedStyle(node).opacity);
      brightest = Math.max(brightest, shown);
    }
    if (brightest >= 0.5) seen.lit = true;
    else if (seen.lit) seen.dark += 1;
    seen.frames += 1;
    requestAnimationFrame(sample);
  };
  window.__leadFaceSampler = seen;
  requestAnimationFrame(sample);
  return true;
})()`;

const STOP_SAMPLER = `(() => {
  const seen = window.__leadFaceSampler;
  seen.run = false;
  const turns = [...seen.turns.values()];
  const round = (value) => Math.round(value * 100) / 100;
  return {
    frames: seen.frames,
    phases: [...seen.phases],
    turns: turns.length,
    xTravel: round(Math.max(0, ...turns.map((turn) => turn.maxX - turn.minX))),
    yTravel: round(Math.max(0, ...turns.map((turn) => turn.maxY - turn.minY))),
    xSpread: round(Math.max(...seen.xs) - Math.min(...seen.xs)),
    x: round(seen.xs.at(-1) ?? Number.NaN),
    darkFrames: seen.dark,
  };
})()`;

const ONE_FACE_ON_NEWEST = `(() => {
  const faces = [...document.querySelectorAll("[data-reading-column] [data-lead-slot]")];
  const newest = [...document.querySelectorAll("article[data-turn-id]")].at(-1);
  return faces.length === 1 && newest?.contains(faces[0]) === true && Number(getComputedStyle(faces[0]).opacity) > 0.99;
})()`;

interface Round {
  readonly prompt: string;
  readonly where: string;
  readonly x: number;
  readonly shots?: { readonly working: string; readonly replied: string };
}

/** Sends a prompt that works, then streams a reply, and proves no Lead face travelled meanwhile. */
const groundedRound = async (ctx: ScenarioContext, threadId: string, round: Round) => {
  const { h, page, check } = ctx;
  await typeInComposer(page, round.prompt);
  await page.eval(START_SAMPLER);
  await page.press("Enter");
  await page.waitFor(
    `${NEWEST_ARTICLE}?.querySelector('[data-work-row="working"] [data-lead-slot]:not([data-leaving])') != null`,
    15_000,
  );
  await Bun.sleep(900);
  if (round.shots !== undefined) await ctx.shot(round.shots.working);
  await waitForIdle(h, threadId);
  await page.waitFor(
    `${NEWEST_ARTICLE}?.querySelector('[data-work-row="receipt"]') != null && !${NEWEST_ARTICLE}.hasAttribute("data-turn-live")`,
    10_000,
  );
  await Bun.sleep(1_200);
  const sampled = asRecord(await page.eval(STOP_SAMPLER), "face samples");
  ctx.note(`${round.where}: ${JSON.stringify(sampled)}`);
  if (round.shots !== undefined) await ctx.shot(round.shots.replied);

  const phases = String(sampled.phases);
  check(
    `${round.where}: the samples span Working for, the streaming reply and the settled receipt`,
    ["working", "streaming", "receipt"].every((phase) => phases.includes(phase)),
    sampled,
  );
  check(
    `${round.where}: on every frame each Lead face holds its x and its y within its turn to ${STILL_PX}px`,
    Number(sampled.xTravel) <= STILL_PX && Number(sampled.yTravel) <= STILL_PX,
    sampled,
  );
  check(
    `${round.where}: every Lead face shares one x, ${round.x}px from the column's left edge`,
    Number(sampled.xSpread) <= STILL_PX && Math.abs(Number(sampled.x) - round.x) <= STILL_PX,
    sampled,
  );
  check(
    `${round.where}: the face hands over by fading in place, lit somewhere on every frame`,
    sampled.darkFrames === 0,
    sampled,
  );
  check(
    `${round.where}: one lit Lead face rests on the newest turn, the one before it gone`,
    await page
      .waitFor(ONE_FACE_ON_NEWEST, 3_000)
      .then(() => true)
      .catch(() => false),
  );
};

const openBot = async (ctx: ScenarioContext, agentId: string) => {
  await ctx.page.resize(1440, 900);
  await ctx.page.goto(ctx.url(`/bots/${agentId}`));
  await ctx.page.waitForSelector(COMPOSER, 15_000);
};

const grounded = async (ctx: ScenarioContext) => {
  const { h, page } = ctx;
  const lead = await createAgent(h, ctx.fx, "Grounded Lead");
  const threadId = lead.primaryThreadId;
  await openBot(ctx, lead.agentId);
  await groundedRound(ctx, threadId, {
    prompt: "Say hello in two short lines [silent][shell:2][slow:2]",
    where: "First turn at 1440px",
    x: GUTTER_X_PX,
  });
  await groundedRound(ctx, threadId, {
    prompt: "Check the charges twice [silent][shell:3][slow:3]",
    where: "Next turn at 1440px",
    x: GUTTER_X_PX,
    shots: { working: "bot-working-obsidian", replied: "bot-replied-obsidian" },
  });

  await page.resize(760, 900);
  await Bun.sleep(600);
  await groundedRound(ctx, threadId, {
    prompt: "Answer narrow [silent][shell:2][slow:2]",
    where: "Narrow at 760px",
    x: 0,
  });

  await page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`);
  await openBot(ctx, lead.agentId);
  await groundedRound(ctx, threadId, {
    prompt: "Check them once more [silent][shell:3][slow:3]",
    where: "Daylight at 1440px",
    x: GUTTER_X_PX,
    shots: { working: "bot-working-daylight", replied: "bot-replied-daylight" },
  });
  await page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" }))`);
};

const leadFaceGrounded: Scenario = {
  id: 78,
  name: "Lead face: grounded on its turn's work row, never travelling",
  run: grounded,
};

export const LEAD_FACE_SCENARIOS: ReadonlyArray<Scenario> = [leadFaceGrounded];
