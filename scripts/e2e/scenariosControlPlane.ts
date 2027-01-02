import {
  type ControlPlaneSeed,
  planApprovalStub,
  RESTING_TITLES,
  seedControlPlane,
  usageLimitsStub,
} from "./controlPlaneSeed.ts";
import { getThreadDetail, turnsOf } from "./fixtures.ts";
import { getString, records } from "./json.ts";
import { bodyIncludes, js, type Scenario, type ScenarioContext, succeeds } from "./scenarioKit.ts";

const DESTINATIONS = ["/work", "/agents", "/reviews"];
const COMPOSER = "[data-composer-input]";
const DECISION = "[data-decision]";
/** Words in the page below the composer's box. */
const UNDER_COMPOSER = `(() => {
  const bottom = document.querySelector("form:has([data-composer-input])").getBoundingClientRect().bottom;
  return [...document.querySelectorAll("main *")]
    .filter((el) => el.children.length === 0 && el.getBoundingClientRect().top >= bottom)
    .map((el) => el.textContent.trim())
    .join(" ")
    .trim();
})()`;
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

const newThread = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.addInitScript(PROJECT_BUTTON_TRACK);
  await open(ctx, "/", COMPOSER);
  const projectButtonAt = await page.eval("window.__projectButtonAt");
  check(
    "The composer holds still while the page loads",
    Array.isArray(projectButtonAt) && projectButtonAt.length === 1,
    { projectButtonAt },
  );
  check(
    "Nothing sits under the composer while requests wait",
    (await page.eval(UNDER_COMPOSER)) === "",
    await page.eval(UNDER_COMPOSER),
  );
  await page.click('nav[aria-label="Pages"] button[aria-label="More"]');
  await page.waitForSelector('[role="menu"] a[href="/work"]', 5000);
  check("More links to Threads", (await page.text('[role="menu"] a[href="/"]')) === "Threads");
  for (const path of DESTINATIONS) {
    check(`The sidebar links to ${path}`, await page.exists(`[role="menu"] a[href="${path}"]`));
  }
  await page.press("Escape");
  await page.waitForGone('[role="menu"]', 5000);
  check(
    "The sidebar has New thread and Search",
    (await page.exists('aside header button[aria-label="New thread"]')) &&
      (await page.exists('aside header button[aria-label="Search"]')),
  );
  check("The quota gauge is in the sidebar", await page.exists("aside [data-quota-gauge]"));
  await ctx.shot("new-thread");

  await page.click("aside [data-quota-gauge]");
  await page.waitForSelector('[aria-label="Plan limits"]', 5_000);
  await Bun.sleep(500);
  await ctx.shot("quota");
  await page.press("Escape");
  await page.waitForGone('[aria-label="Plan limits"]', 5_000);
};

const decisions = async (ctx: ScenarioContext, seed: ControlPlaneSeed) => {
  const { h, page, check } = ctx;
  await page.press("j", ["Control"]);
  const opened = await succeeds(page.waitForSelector(DECISION, 10_000));
  check(
    "Ctrl+J opens the first decision on the board",
    opened && (await page.eval("location.pathname")) === "/work",
  );
  const shown = () =>
    page.eval(`document.querySelector(${js(DECISION)})?.dataset.decision ?? null`);
  const position = () => page.text("[data-decision-position]");
  // Other scenarios leave requests too, and the open one moves as they load in around it.
  await succeeds(page.waitForSelector(`${DECISION}:not([data-decision-kind="unread"])`, 10_000));
  const total = Number(String(await position()).split(" of ")[1]);
  for (let step = 1; step < total; step += 1) await page.press("k");
  check("K reaches the first decision", String(await position()).startsWith("1 of"));
  const first = await shown();
  await page.press("j");
  check("J moves to the next decision", (await shown()) !== first, await position());
  await page.press("k");
  check("K moves back", (await shown()) === first, await position());

  const approvals = async () => {
    const details = await Promise.all(seed.asking.map((id) => getThreadDetail(h, id)));
    return details.flatMap(turnsOf).flatMap((turn) => records(turn.approvals ?? [], "approvals"));
  };
  const seeded = (await approvals()).map((approval) => `ask:${getString(approval, "id")}`);
  for (let step = 1; step < total && !seeded.includes(String(await shown())); step += 1) {
    await page.press("j");
  }
  const target = String(await shown());
  check("J reaches a seeded request", seeded.includes(target), { target, seeded });
  check(
    "The dialog shows the exact command",
    /bun test|curl/.test(String(await page.text("[data-decision-command]"))),
  );
  await Bun.sleep(400);
  await ctx.shot("decision");

  await page.press("a");
  const answered = await succeeds(page.waitForGone(`[data-decision=${js(target)}]`, 8_000));
  check("A allows the open request", answered, { target });
  const allowed = (await approvals()).filter((approval) => approval.selectedOptionId === "allow");
  check(
    "Only the open request was allowed",
    allowed.length === 1 && `ask:${getString(allowed[0] ?? {}, "id")}` === target,
    { target, allowed },
  );
  if (await page.exists(DECISION)) await page.press("Escape");
  check("Escape closes the dialog", await succeeds(page.waitForGone(DECISION, 5_000)));
};

const workBoard = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await open(ctx, "/work", "[data-work-card]");
  await page.waitForSelector("[data-worktree-slot]", 10_000);
  const slots = await page.eval(
    `${js(RESTING_TITLES)}.map((title) => [...document.querySelectorAll("[data-work-card]")]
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
  await open(ctx, `/reviews?review=${seed.reviewId}`, '[data-tab="diff"]');
  check("The proof card shows", await page.exists('section[aria-label="Proof"] li'));
  await ctx.shot("review");

  await page.click('[data-tab="diff"]');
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
    await succeeds(page.waitForSelector('[data-hunk-state="rejected"]', 8_000)),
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
  await open(ctx, `/threads/${waiting}`, "[data-permission-card]");
  check(
    "Outside Plan Mode a plan is a plain request",
    !(await page.exists("[data-plan-checkpoint]")),
  );

  await h.apiOk("PATCH", `/api/threads/${waiting}`, { interactionMode: "plan" });
  await page.goto(ctx.url(`/threads/${waiting}`));
  const shown = await succeeds(page.waitForSelector("[data-plan-text]", 15_000));
  const text = String(await page.text("[data-plan-text]").catch(() => ""));
  check("In Plan Mode the plan renders as Markdown", shown && !/##|`/.test(text), { text });
  await Bun.sleep(700);
  await ctx.shot("plan");

  const edit = await page.pick("[data-plan-checkpoint] button", { text: "Edit", exact: true });
  await page.click(edit ?? "");
  check(
    "Edit opens the plan line by line",
    await succeeds(page.waitForSelector("[data-plan-step]", 5_000)),
  );
};

const controlPlane: Scenario = {
  id: 110,
  name: "Control plane",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    const seed = await seedControlPlane(h, fx);
    await page.resize(1600, 900);
    await page.addInitScript(usageLimitsStub());

    await newThread(ctx);
    await decisions(ctx, seed);
    await workBoard(ctx);
    await open(ctx, "/agents", "main h1, main h2");
    await ctx.shot("agents");
    await reviewDetail(ctx, seed);

    await open(ctx, "/settings/stack", '[aria-label="Enable model stack"]');
    if (await page.exists('[aria-label="Enable model stack"][aria-checked="false"]')) {
      await page.click('[aria-label="Enable model stack"]');
    }
    await page.waitForSelector('[aria-label="Scope"]', 10_000);
    check(
      "The model stack opens directly to roles and seats",
      await succeeds(bodyIncludes(page, "Review seats")),
    );
    await ctx.shot("model-stack");
    await planCheckpoint(ctx, seed);
    await page.resize(1440, 900);
  },
};

export const CONTROL_PLANE_SCENARIOS: ReadonlyArray<Scenario> = [controlPlane];
