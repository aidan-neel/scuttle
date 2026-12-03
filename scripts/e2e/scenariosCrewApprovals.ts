import { waitForIdle } from "./fixtures.ts";
import { asRecord } from "./json.ts";
import { js, type Scenario } from "./scenarioKit.ts";
import { settleCrew, startCaptainCrew } from "./scenariosCrew.ts";

const CREW_APPROVALS = 'section[aria-label="Subagents waiting on you"]';

const delegationStatus = async (
  ctx: Parameters<Scenario["run"]>[0],
  delegationId: string,
): Promise<string> =>
  String(
    asRecord(await ctx.h.apiOk("GET", `/api/delegations/${delegationId}`), "delegation").status,
  );

const crewApprovals: Scenario = {
  id: 55,
  name: "A worker's permission request shows in its bot's thread and is answered there",
  run: async (ctx) => {
    const { h, page, check } = ctx;
    const seed = await startCaptainCrew(ctx, "Captain Approvals", "Approval worker", "Prepare");
    await settleCrew(ctx, seed);
    await h.apiOk("PATCH", `/api/threads/${seed.childThreadId}`, {
      runtimeMode: "approval-required",
    });
    await h.apiOk("POST", `/api/delegations/${seed.delegationId}/messages`, {
      message: "Run the tests [permission]",
    });

    await page.goto(ctx.url(`/bots/${seed.agentId}`));
    const shown = await page
      .waitForSelector(CREW_APPROVALS, 20_000)
      .then(() => true)
      .catch(() => false);
    check("The bot's thread shows the worker's pending approval", shown);
    if (!shown) return;
    await Bun.sleep(300);
    const panel = asRecord(
      await page.eval(`(() => {
        const el = document.querySelector(${js(CREW_APPROVALS)});
        return {
          text: el.innerText,
          buttons: [...el.querySelectorAll("button")].map((b) => b.textContent.trim()),
        };
      })()`),
      "panel",
    );
    const text = String(panel.text);
    check(
      "It names the worker by key and title",
      text.includes(seed.key) && text.includes(seed.title),
      text,
    );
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
    await waitForIdle(h, seed.childThreadId);
    const status = await delegationStatus(ctx, seed.delegationId);
    check("The worker continues and completes", status === "completed", status);
    await ctx.shot("crew-approval-answered");
  },
};

export const CREW_APPROVAL_SCENARIOS: ReadonlyArray<Scenario> = [crewApprovals];
