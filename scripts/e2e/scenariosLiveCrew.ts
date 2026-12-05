import { createAgent, waitForRunning } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { js, type Scenario, type ScenarioContext, succeeds, TAB } from "./scenarioKit.ts";
import { type CrewSeed, delegateFromCaptain, settleCrew } from "./scenariosCrew.ts";

const THEME_KEY = "scuttle.preferences.v1";
const DOCK = "[data-crew-dock]";
const RAIL = "[data-crew-rail]";
const WORKER_ROWS = `${DOCK} [data-crew-member]`;
const SHOW_RAIL = 'button[aria-label="Show live crew rail"]';
const HIDE_RAIL = 'button[aria-label="Close live crew rail"]';

interface Lead {
  readonly agentId: string;
  readonly primaryThreadId: string;
}

const startWorker = (ctx: ScenarioContext, lead: Lead, title: string, brief: string) =>
  delegateFromCaptain(ctx, lead, title, brief);

const askForPermission = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
    runtimeMode: "approval-required",
  });
  await ctx.h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
    message: "Run the tests before the push [permission]",
  });
};

const noOverflow = async (ctx: ScenarioContext) => {
  const widths = await ctx.page.eval(
    "[document.documentElement.scrollWidth, document.documentElement.clientWidth]",
  );
  return Array.isArray(widths) && widths[0] === widths[1];
};

const dockText = async (ctx: ScenarioContext) =>
  String(await ctx.page.eval(`document.querySelector(${js(DOCK)})?.innerText ?? ""`));

const liveCrewDock: Scenario = {
  id: 67,
  name: "Live crew: presence line, docked crew, optional rail, sidebar and tab cues",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const lead = await createAgent(h, fx, "Scuttle Lead");
    const asking = await startWorker(ctx, lead, "Drop the 40 MB fixture", "Look at the fixture");
    await settleCrew(ctx, asking);
    const shell = await startWorker(ctx, lead, "Rerun the bench", "Rerun it [shell:240]");
    await startWorker(ctx, lead, "Watch the cache hit rate", "Watch it [slow:240]");
    const done = await startWorker(ctx, lead, "Sort bots by last activity", "Sort them");
    await settleCrew(ctx, done);
    await askForPermission(ctx, asking);
    await h.apiOk("POST", `/api/threads/${lead.primaryThreadId}/turns`, {
      prompt: "Check the rerun [shellnote:240]",
    });
    await waitForRunning(h, lead.primaryThreadId);

    await page.resize(1440, 940);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(DOCK, 20_000);
    const rows = await succeeds(
      page.waitFor(`document.querySelectorAll(${js(WORKER_ROWS)}).length === 4`, 20_000),
    );
    check("The dock lists the four workers of this round", rows, await page.count(WORKER_ROWS));
    const noted = await succeeds(
      page.waitFor(
        `document.querySelector(${js(DOCK)})?.innerText.includes("Check the bench rerun")`,
        15_000,
      ),
    );
    const header = await dockText(ctx);
    check("The Lead's line shows its own words for the shell call", noted, header);
    check("The command rides along as tool truth", header.includes("running bun test"), header);
    check("The Lead's line carries a live timer", /· \d+s/.test(header), header);

    const askShown = await succeeds(
      page.waitFor(
        `[...document.querySelectorAll(${js(`${DOCK} button`)})].some((b) => b.textContent.trim() === "Allow once")`,
        20_000,
      ),
    );
    check("A worker's permission ask answers inline in its row", askShown);
    const summary = await dockText(ctx);
    check(
      "The summary counts working, waiting and finished workers",
      /2 working · 1 needs you · 1 done/.test(summary),
      summary,
    );

    const shellRow = `${DOCK} [data-crew-member=${js(shell.childThreadId)}]`;
    const peek = await succeeds(page.waitForSelector(`${shellRow} button[aria-expanded]`, 15_000));
    check("A worker running a shell call offers Peek", peek);
    if (peek) await page.click(`${shellRow} button[aria-expanded]`);
    const tail = await succeeds(
      page.waitFor(
        `document.querySelector(${js(`${shellRow} [role="log"]`)})?.innerText.includes("recoder case")`,
        10_000,
      ),
    );
    check("Peek shows the worker's real output tail", tail);
    check("The page has no horizontal overflow at 1440px", await noOverflow(ctx));

    const subtitle = String(
      await page.eval(
        `document.querySelector('[aria-labelledby="agents-heading"] [data-live-subtitle]')?.textContent ?? ""`,
      ),
    );
    check(
      "The sidebar row shows the Lead's live phrase",
      subtitle.includes("Check the bench rerun"),
      subtitle,
    );
    check("The rail is off until someone opens it", !(await page.exists(RAIL)));
    await Bun.sleep(1_200);
    await ctx.shot("obsidian-dock");

    await page.goto(ctx.url(`/threads/${shell.childThreadId}`));
    const leadTab = `[...document.querySelectorAll(${js(TAB)})].find((tab) => tab.textContent.includes("Scuttle Lead"))`;
    const tabTimer = await succeeds(
      page.waitFor(`/\\d+s$/.test((${leadTab})?.textContent.trim() ?? "")`, 10_000),
    );
    check(
      "A background tab with a running turn shows its turn time",
      tabTimer,
      await page.eval(`(${leadTab})?.textContent ?? null`),
    );
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKER_ROWS, 20_000);

    await page.click(SHOW_RAIL);
    const railOpen = await succeeds(page.waitForSelector(RAIL, 5_000));
    check("The rail toggle opens the Live Crew Rail", railOpen);
    const tape = await page.count(`${RAIL} ol[aria-label="Activity"] li`);
    check("The rail's tape lists live transitions", tape > 0, tape);
    check("The page has no horizontal overflow with the rail open", await noOverflow(ctx));
    await Bun.sleep(600);
    await ctx.shot("obsidian-rail-open");
    await page.click(HIDE_RAIL);
    await page.waitForGone(RAIL, 5_000);

    await page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`,
    );
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKER_ROWS, 20_000);
    if (await page.exists(`${shellRow} button[aria-expanded="false"]`)) {
      await page.click(`${shellRow} button[aria-expanded="false"]`);
    }
    check(
      "The daylight theme is applied",
      (await page.eval("document.documentElement.dataset.appearance")) === "light",
    );
    await Bun.sleep(1_200);
    await ctx.shot("daylight-dock");

    await page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" }))`,
    );
    await page.resize(740, 900);
    await page.goto(ctx.url(`/bots/${lead.agentId}`));
    await page.waitForSelector(WORKER_ROWS, 20_000);
    check("The page has no horizontal overflow at 740px", await noOverflow(ctx));
    await page.click(SHOW_RAIL);
    await page.waitForSelector(RAIL, 5_000);
    const railRect = await page.rect(RAIL);
    check(
      "At 740px the rail floats inside the window",
      railRect !== null && railRect.x >= 0 && railRect.x + railRect.width <= 741,
      railRect,
    );
    check("The rail adds no horizontal overflow at 740px", await noOverflow(ctx));
    await page.click(HIDE_RAIL);
    await page.waitForGone(RAIL, 5_000);
    await Bun.sleep(800);
    await ctx.shot("narrow-740");

    await h
      .apiOk("POST", `/api/threads/${lead.primaryThreadId}/workers/stop`, {})
      .catch(() => undefined);
    await h
      .apiOk("POST", `/api/threads/${lead.primaryThreadId}/interrupt`, {})
      .catch(() => undefined);
    await h
      .apiOk("POST", `/api/threads/${asking.childThreadId}/interrupt`, {})
      .catch(() => undefined);
    const folded = await succeeds(page.waitForGone(DOCK, 30_000));
    check(
      "The dock folds away once the Lead and its crew stop",
      folded,
      asRecord(
        await page.eval(`({ text: document.querySelector(${js(DOCK)})?.innerText ?? null })`),
        "dock",
      ),
    );
  },
};

export const LIVE_CREW_SCENARIOS: ReadonlyArray<Scenario> = [liveCrewDock];
