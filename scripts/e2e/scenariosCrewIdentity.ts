import { waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";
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
      parentTab: Boolean(document.querySelector('[role="tab"] [title$=${js(`Subagent of ${NAME}`)}]')),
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

    const menuButton = `button[aria-label=${js(`${NAME} options`)}]`;
    const menu = `[role="menu"][aria-label=${js(`${NAME} actions`)}]`;
    await page.goto(ctx.url(`/bots/${seed.agentId}`));
    await page.waitForSelector(menuButton, 20_000);
    await Bun.sleep(500);
    await page.click(menuButton);
    await page.waitForSelector(menu, 5_000);
    await page.waitFor(`document.querySelector(${js(menu)})?.textContent.includes("42.6k")`, 5_000);
    const tokens = await page.text(`${menu} [role="menuitem"]`);
    check(
      "Agent menu shows the completed lead turn while a worker runs",
      tokens?.replace(/\s+/g, "") === "Tokens42.6k",
      tokens,
    );
    await Bun.sleep(300);
    await ctx.shot("captain-tokens-menu");
    await page.click(`${menu} [role="menuitem"]`);
    const breakdown = await succeeds(
      page.waitForSelector('[aria-label="Agent token breakdown"]', 5_000),
    );
    check("Choosing Tokens opens the token breakdown", breakdown);
    await Bun.sleep(400);
    await ctx.shot("captain-tokens-breakdown");
    await page.press("Escape");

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
      String(followUp.text).includes(`Received message from ${NAME}`),
      followUp.text,
    );
    await ctx.shot("worker-follow-up");

    await waitForIdle(h, seed.primaryThreadId);
    await h.apiOk("POST", `/api/threads/${seed.primaryThreadId}/turns`, {
      prompt: "Reply with **bold** and `ticks`",
    });
    await waitForIdle(h, seed.primaryThreadId);

    await page.goto(ctx.url(`/threads/${seed.primaryThreadId}`));
    const redirected = await succeeds(
      page.waitFor(`location.pathname === ${js(`/bots/${seed.agentId}`)}`, 10_000),
    );
    check("An agent's primary thread opens on its agent page", redirected);
    await page.goto(ctx.url(`/agents/${seed.agentId}`));
    const legacy = await page
      .waitFor(`location.pathname === ${js(`/bots/${seed.agentId}`)}`, 10_000)
      .then(() => true)
      .catch(() => false);
    check("A legacy /agents link redirects to the bot page", legacy);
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
