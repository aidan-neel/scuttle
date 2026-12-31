import {
  type ControlPlaneSeed,
  planApprovalStub,
  SEEDED_TITLES,
  seedControlPlane,
  usageLimitsStub,
} from "./controlPlaneSeed.ts";
import { getThreadDetail, turnsOf } from "./fixtures.ts";
import { getString, records } from "./json.ts";
import { bodyIncludes, js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const DESTINATIONS = ["/", "/work", "/agents", "/reviews"];
const INBOX_ROW = '[data-inbox-row][data-inbox-kind="approval"]';
const HUNK = "[data-hunk-state]";
const PROJECT_BUTTON_TRACK = `(() => {
  const seen = (window.__projectButtonAt = []);
  const sample = () => {
    const rect = document.querySelector('[aria-label^="Project:"]')?.getBoundingClientRect();
    const at = rect && [Math.round(rect.left), Math.round(rect.top)].join();
    if (at && seen.at(-1) !== at) seen.push(at);
    requestAnimationFrame(sample);
  };
  sample();
})()`;

const open = async ({ page, url }: ScenarioContext, path: string, ready: string) => {
  await page.goto(url(path));
  await page.waitForSelector(ready, 20_000);
  await Bun.sleep(700);
};

const homeInbox = async (ctx: ScenarioContext, seed: ControlPlaneSeed) => {
  const { h, page, check } = ctx;
  await page.addInitScript(PROJECT_BUTTON_TRACK);
  await open(ctx, "/", INBOX_ROW);
  const projectButtonAt = await page.eval("window.__projectButtonAt");
  check(
    "The composer holds still while the inbox loads",
    Array.isArray(projectButtonAt) && projectButtonAt.length === 1,
    { projectButtonAt },
  );
  for (const path of DESTINATIONS) {
    check(`The sidebar links to ${path}`, await page.exists(`aside a[href="${path}"]`));
  }
  check("The quota gauge is in the sidebar", await page.exists("aside [data-quota-gauge]"));
  await ctx.shot("home");

  await page.press("j", ["Control"]);
  const focused = "document.activeElement?.matches('[data-inbox-row]') === true";
  check("Ctrl+J focuses the inbox", await succeeds(page.waitFor(focused, 3_000)));
  const activeRow = () => page.eval("document.activeElement?.dataset.inboxRow ?? null");
  const first = await activeRow();
  await page.press("j");
  check("J moves to the next row", (await activeRow()) !== first, await activeRow());
  await page.press("k");
  check("K moves back", (await activeRow()) === first, await activeRow());
  await ctx.shot("home-focused");

  const approvals = async () => {
    const details = await Promise.all(seed.asking.map((id) => getThreadDetail(h, id)));
    return details.flatMap(turnsOf).flatMap((turn) => records(turn.approvals ?? [], "approvals"));
  };
  const seeded = (await approvals()).map((approval) => `ask:${getString(approval, "id")}`);
  // Other scenarios can leave requests above the seeded ones.
  const rows = await page.count("[data-inbox-row]");
  for (let step = 0; step < rows && !seeded.includes(String(await activeRow())); step += 1) {
    await page.press("j");
  }
  const target = String(await activeRow());
  check("J reaches a seeded request", seeded.includes(target), { target, seeded });

  await page.press("a");
  const answered = await succeeds(page.waitForGone(`[data-inbox-row=${js(target)}]`, 8_000));
  check("A allows the focused request", answered, { target });
  const allowed = (await approvals()).filter((approval) => approval.selectedOptionId === "allow");
  check(
    "Only the focused request was allowed",
    allowed.length === 1 && `ask:${getString(allowed[0] ?? {}, "id")}` === target,
    { target, allowed },
  );

  await page.click("aside [data-quota-gauge]");
  await page.waitForSelector('[aria-label="Plan limits"]', 5_000);
  await Bun.sleep(500);
  await ctx.shot("quota");
  await page.press("Escape");
};

const workBoard = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await open(ctx, "/work", "[data-work-card]");
  await page.waitForSelector("[data-worktree-slot]", 10_000);
  const slots = await page.eval(
    `${js(SEEDED_TITLES)}.map((title) => [...document.querySelectorAll("[data-work-card]")]
      .find((card) => card.textContent.includes(title))
      ?.querySelector("[data-worktree-slot]")?.textContent ?? null)`,
  );
  const [first, second] = Array.isArray(slots) ? slots : [];
  check("Each worktree shows its own slot", !!first && !!second && first !== second, { slots });
  check("A passing proof shows", await succeeds(bodyIncludes(page, "Checks passed")));
  check("A failing proof names its check", await succeeds(bodyIncludes(page, "Lint failed")));
  await ctx.shot("work");
};

const reviewDetail = async (ctx: ScenarioContext, seed: ControlPlaneSeed) => {
  const { h, page, check } = ctx;
  await open(ctx, `/reviews?review=${seed.reviewId}`, '[data-review-tab="diff"]');
  check("The proof card shows", await page.exists('section[aria-label="Proof"] li'));
  await ctx.shot("review");

  await page.click('[data-review-tab="diff"]');
  await page.waitForSelector(HUNK, 10_000);
  await Bun.sleep(400);
  const chapters = await page.eval(
    '[...document.querySelectorAll("[data-diff-chapter]")].map((el) => el.dataset.diffChapter)',
  );
  check(
    "Chapters run contracts, core, tests",
    js(chapters) === js(["contracts", "core", "tests"]),
    {
      chapters,
    },
  );
  check("The two edits in one file are two hunks", (await page.count(HUNK)) === 4, {
    hunks: await page.count(HUNK),
  });
  await ctx.shot("diff");

  await page.click(`${HUNK} button:last-of-type`);
  check(
    "Keep marks the hunk",
    await succeeds(page.waitForSelector('[data-hunk-state="kept"]', 5_000)),
  );
  const turns = turnsOf(await getThreadDetail(h, seed.author)).length;
  const reject = await page.pick('[data-hunk-state="open"] button', {
    text: "Reject",
    exact: true,
  });
  await page.click(reject ?? "");
  check(
    "Reject goes to the agent",
    await succeeds(page.waitForSelector('[data-hunk-state="sent"]', 8_000)),
  );
  const after = turnsOf(await getThreadDetail(h, seed.author)).length;
  check("The authoring thread got one message", after === turns + 1, { turns, after });
  await ctx.shot("diff-verdicts");
};

const planCheckpoint = async (ctx: ScenarioContext, seed: ControlPlaneSeed) => {
  const { h, page, check } = ctx;
  await page.addInitScript(planApprovalStub);
  let waiting = "";
  for (const id of seed.asking) {
    const turns = turnsOf(await getThreadDetail(h, id));
    if (JSON.stringify(turns).includes('"status":"pending"')) waiting = id;
  }
  await page.goto(ctx.url(`/threads/${waiting}`));
  const shown = await succeeds(page.waitForSelector("[data-plan-checkpoint]", 15_000));
  check("A wide plan opens as editable steps", shown);
  await Bun.sleep(700);
  await ctx.shot("plan");
};

const controlPlane: Scenario = {
  id: 110,
  name: "Control plane",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const seed = await seedControlPlane(h, fx);
    await page.resize(1600, 900);
    await page.addInitScript(usageLimitsStub());

    await homeInbox(ctx, seed);
    await workBoard(ctx);
    await open(ctx, "/agents", "main h1, main h2");
    await ctx.shot("agents");
    await reviewDetail(ctx, seed);

    await open(ctx, "/settings/stack", '[aria-label="Enable model stack"]');
    await page.waitForSelector('section[aria-label$=" models"]', 10_000);
    check("A preset previews its models", await page.exists("[data-changed]"));
    await ctx.shot("model-stack");
    await planCheckpoint(ctx, seed);
    await page.resize(1440, 900);
  },
};

export const CONTROL_PLANE_SCENARIOS: ReadonlyArray<Scenario> = [controlPlane];
