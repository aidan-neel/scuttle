import { createAgent, waitForIdle, waitForRunning } from "./fixtures.ts";
import { GPU_PROBE_STUB } from "./gpuProbeStub.ts";
import { asRecord } from "./json.ts";
import { MOTION_PROBE } from "./motionProbe.ts";
import {
  COMPOSER,
  js,
  type Scenario,
  type ScenarioContext,
  typeInComposer,
} from "./scenarioKit.ts";
import { type CrewSeed, delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';
const LIVE_CREW_ROW = '[data-crew-row="live"]';
const HANDOFF_TOGGLE = "[data-crew-row] [data-crew-header] button[aria-expanded]";
const ASK = "[data-bot-tail] [data-crew-ask]";

const list = (value: unknown) => (Array.isArray(value) ? value.map(String) : []);

const askForPermission = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
    runtimeMode: "approval-required",
  });
  await ctx.h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
    message: "Run the tests before the push [permission]",
  });
};

const runFlow = async (ctx: ScenarioContext) => {
  const { h, fx, page } = ctx;
  const lead = await createAgent(h, fx, "Motion Lead");
  await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, { prompt: "Say hello" });
  await waitForIdle(h, lead.primaryThreadId);

  await page.resize(1440, 900);
  await page.goto(ctx.url(`/bots/${lead.agentId}`));
  await page.waitForSelector(COMPOSER, 20_000);
  await Bun.sleep(1_200);
  await page.eval(MOTION_PROBE);

  await typeInComposer(page, "Plan the release [slow:3]");
  await page.press("Enter");
  await waitForRunning(h, lead.primaryThreadId);
  await waitForIdle(h, lead.primaryThreadId);
  await Bun.sleep(600);

  const bench = await delegateFromCaptain(ctx, lead, "Rerun the bench", "Rerun it [slow:2]");
  await page.waitForSelector(LIVE_CREW_ROW, 15_000);
  await settleCrew(ctx, bench);
  await Bun.sleep(800);
  const sort = await delegateFromCaptain(ctx, lead, "Sort bots", "Sort them [slow:14]");
  await page.waitForSelector(LIVE_CREW_ROW, 15_000);
  await Bun.sleep(1_500);
  await askForPermission(ctx, bench);
  await page.waitForSelector(ASK, 15_000);
  await Bun.sleep(800);
  const allow = await page.pick(`${ASK} button`, { text: "Allow once", exact: true });
  if (allow !== null) await page.click(allow);
  await page.waitForGone(ASK, 15_000);
  await waitForIdle(h, bench.childThreadId);
  await page.waitForSelector(LIVE_CREW_ROW, 15_000);
  await page.click(HANDOFF_TOGGLE);
  await Bun.sleep(700);
  await page.click(HANDOFF_TOGGLE);
  await Bun.sleep(700);
  await settleCrew(ctx, sort);
  await page.waitForGone(LIVE_CREW_ROW, 20_000).catch(() => undefined);
  await Bun.sleep(800);
  await page.click(SHOW_RAIL);
  await page.waitForSelector("[data-crew-rail]", 5_000);
  await Bun.sleep(900);
  await page.click(HIDE_RAIL);
  await Bun.sleep(900);
};

const motionAudit: Scenario = {
  id: 73,
  name: "Motion audit: the bot view never jumps, snaps, or pops",
  run: async (ctx) => {
    const { page, check } = ctx;
    const reduced = process.env.SCUTTLE_MOTION_REDUCED === "1";
    await page.addInitScript(GPU_PROBE_STUB);
    if (reduced) await page.emulateReducedMotion(true);
    await runFlow(ctx);
    const result = asRecord(await page.eval("window.__motionProbe.stop()"), "motion");
    const jumps = list(result.jumps);
    const scrolls = list(result.scrolls);
    const adds = list(result.adds);
    const removes = list(result.removes);
    ctx.note(
      `MOTION ${JSON.stringify({ reduced, frames: Number(result.frames), jumps, scrolls, adds, removes })}`,
    );
    await ctx.shot("end");
    check("Nothing jumps in one frame", jumps.length === 0, jumps);
    check("The transcript never scroll-jumps", scrolls.length === 0, scrolls);
    check("Nothing appears without animating in", adds.length === 0, adds);
    check("Nothing leaves without animating out", removes.length === 0, removes);
    check("The probe sampled frames", Number(result.frames) > 300, result.frames);
    check(
      "The page is still on the bot view",
      (await page.eval(`location.pathname.startsWith(${js("/bots/")})`)) === true,
    );
  },
};

export const MOTION_SCENARIOS: ReadonlyArray<Scenario> = [motionAudit];
