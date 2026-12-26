import { waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { COMPOSER, js, type Scenario } from "./scenarioKit.ts";
import {
  delegateFromCaptain,
  LIVE_CREW_ROW,
  settleCrew,
  startCaptainCrew,
} from "./scenariosCrew.ts";

const CREW_APPROVALS = "[data-bot-tail] [data-crew-ask]";

const delegationStatus = async (
  ctx: Parameters<Scenario["run"]>[0],
  delegationId: string,
): Promise<string> =>
  String(
    asRecord(await ctx.h.apiOk("GET", `/api/delegations/${delegationId}`), "delegation").status,
  );

const crewApprovals: Scenario = {
  id: 55,
  name: "A bot's thread answers its workers' permission requests and stops them all",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const seed = await startCaptainCrew(ctx, "Captain Approvals", "Approval worker", "Prepare");
    await settleCrew(ctx, seed);
    await h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
      runtimeMode: "approval-required",
    });
    await page.goto(ctx.url(`/bots/${seed.agentId}`));
    await page.waitForSelector("article[data-turn-id]", 20_000);
    check("No request shows before a worker asks", !(await page.exists(CREW_APPROVALS)));
    await h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
      message: "Run the tests [permission]",
    });

    const shown = await page
      .waitForSelector(CREW_APPROVALS, 20_000)
      .then(() => true)
      .catch(() => false);
    check("The worker's request shows in the open bot thread without a reload", shown);
    if (!shown) return;
    await Bun.sleep(300);
    check(
      "The worker waiting for approval keeps its crew row, which says it needs the user",
      String(await page.text('[data-crew-row="waiting"]').catch(() => "")).includes(
        "1 worker needs you",
      ),
    );
    const panel = asRecord(
      await page.eval(`(() => {
        const el = document.querySelector(${js(CREW_APPROVALS)}).closest("[data-crew-ask]");
        return {
          text: el.innerText,
          buttons: [...el.querySelectorAll("button")].map((b) => b.textContent.trim()),
        };
      })()`),
      "panel",
    );
    const text = String(panel.text);
    check("It names the worker that asks", text.includes(`${seed.key} needs your approval`), text);
    check("It shows what the worker asks", text.includes("Run bun test"), text);
    const buttons = Array.isArray(panel.buttons) ? panel.buttons.map(String) : [];
    check(
      "It offers the worker's own options",
      buttons.includes("Allow once") && buttons.includes("Reject"),
      buttons,
    );
    await ctx.shot("crew-approval");

    const allow = await page.pick(`${CREW_APPROVALS} button`, { text: "Allow once", exact: true });
    check("The allow button can be found", allow !== null);
    if (allow === null) return;
    await page.click(allow);
    const gone = await page
      .waitForGone(CREW_APPROVALS, 15_000)
      .then(() => true)
      .catch(() => false);
    check("Answering removes the request from the bot's thread", gone);
    await Bun.sleep(300);
    const focused = String(
      await page.eval(`document.activeElement?.id || document.activeElement?.tagName`),
    );
    check(
      "Answering the last request hands focus back to the composer",
      focused.startsWith("composer-"),
      focused,
    );
    await waitForIdle(h, seed.childThreadId);
    const status = await delegationStatus(ctx, seed.delegationId);
    check("The worker continues and completes", status === "completed", status);
    await ctx.shot("crew-approval-answered");

    const slow = await delegateFromCaptain(ctx, seed, "Slow worker", "Grind [slow:30]");
    const stop = 'form button[aria-label="Stop all workers"]';
    await page.waitForSelector(LIVE_CREW_ROW, 20_000);
    check(
      "The crew row has no Stop all button",
      !(await page.exists(`${LIVE_CREW_ROW} button[aria-label="Stop all workers"]`)),
    );
    const offered = await page
      .waitForSelector(stop, 20_000)
      .then(() => true)
      .catch(() => false);
    check("The composer names all workers as the target when the lead is idle", offered);
    if (!offered) return;
    await page.click(COMPOSER);
    await page.press("Escape");
    const stopped = await page
      .waitForGone(LIVE_CREW_ROW, 15_000)
      .then(() => true)
      .catch(() => false);
    check("Esc in the composer stops the workers and clears the crew row", stopped);
    const slowStatus = await delegationStatus(ctx, slow.delegationId);
    check("Stopping cancels the running worker", slowStatus === "canceled", slowStatus);
  },
};

export const CREW_APPROVAL_SCENARIOS: ReadonlyArray<Scenario> = [crewApprovals];
