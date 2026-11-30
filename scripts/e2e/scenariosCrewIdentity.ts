import { waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";
import { type CrewSeed, settleCrew, startCaptainCrew } from "./scenariosCrew.ts";

const NAME = "Captain Identity";

const workerPage = async (ctx: ScenarioContext, seed: CrewSeed) => {
  await ctx.page.goto(ctx.url(`/threads/${seed.childThreadId}`));
  await ctx.page.waitForSelector('section[aria-label="Brief"]', 20_000);
  await Bun.sleep(1_500);
};

const probeWorker = async (ctx: ScenarioContext) =>
  asRecord(
    await ctx.page.eval(`(() => ({
      parentTab: Boolean(document.querySelector('[role="tab"] [title=${js(`Subagent of ${NAME}`)}]')),
      scrollToEnd: [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Scroll to end")),
      briefTimestamps: document.querySelectorAll("article[data-turn-id]").item(0).querySelectorAll(":scope > p").length,
      text: document.querySelector('section[aria-label="Brief"]').parentElement.innerText,
    }))()`),
    "workerProbe",
  );

const crewIdentity: Scenario = {
  id: 19,
  name: "Worker identity, parent follow-up label, plain-text sidebar, captain thread redirect",
  run: async (ctx) => {
    const { page, check, h } = ctx;
    const seed = await startCaptainCrew(ctx, NAME, "Identity worker", "Check identity [slow:10]");

    const costButton = '[aria-label^="Agent cost"]';
    await page.goto(ctx.url(`/agents/${seed.agentId}`));
    await page.waitForSelector(costButton, 20_000);
    await Bun.sleep(500);
    const cost = await page.eval(`document.querySelector(${js(costButton)}).textContent.trim()`);
    check(
      "Cost header says pending instead of $0.00 during a first run",
      cost === "Cost pending",
      cost,
    );
    await ctx.shot("captain-cost-pending");

    await workerPage(ctx, seed);
    const running = await probeWorker(ctx);
    check("Directly loaded worker tab shows its parent agent", running.parentTab === true, running);
    check(
      "Running first turn adds no empty scroll below the brief",
      running.scrollToEnd === false,
      running,
    );
    check(
      "No timestamp divider repeats the brief card's time",
      running.briefTimestamps === 0,
      running,
    );
    await ctx.shot("worker-running");

    await settleCrew(ctx, seed);
    await h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
      message: "Recheck the parent label",
    });
    await waitForIdle(h, seed.childThreadId);
    await workerPage(ctx, seed);
    const followUp = await probeWorker(ctx);
    check(
      "Parent follow-up is attributed to the agent, not shown as the user's own message",
      String(followUp.text).includes(`From ${NAME}`),
      followUp.text,
    );
    await ctx.shot("worker-follow-up");

    await waitForIdle(h, seed.primaryThreadId);
    await h.apiOk("POST", `/api/threads/${seed.primaryThreadId}/turns`, {
      prompt: "Reply with **bold** and `ticks`",
    });
    await waitForIdle(h, seed.primaryThreadId);

    await page.goto(ctx.url(`/threads/${seed.primaryThreadId}`));
    const redirected = await page
      .waitFor(`location.pathname === ${js(`/agents/${seed.agentId}`)}`, 10_000)
      .then(() => true)
      .catch(() => false);
    check("An agent's primary thread opens on its agent page", redirected);
    await Bun.sleep(1_200);
    const captain = asRecord(
      await page.eval(`(() => ({
        agentTabs: [...document.querySelectorAll('[role="tab"]')].filter((t) => t.textContent.trim().startsWith(${js(NAME)})).length,
        sidebar: document.querySelector("aside")?.innerText ?? "",
      }))()`),
      "captainProbe",
    );
    check(
      "The captain has one tab, not a second plain-thread tab",
      captain.agentTabs === 1,
      captain,
    );
    const sidebar = String(captain.sidebar);
    check(
      "Sidebar subtitle follows the captain's latest reply",
      sidebar.includes("Reply with bold and ticks"),
      sidebar,
    );
    check("Sidebar subtitle shows no raw Markdown", !/\*\*|`/.test(sidebar), sidebar);
    await ctx.shot("captain-redirect");
  },
};

export const CREW_IDENTITY_SCENARIOS: ReadonlyArray<Scenario> = [crewIdentity];
