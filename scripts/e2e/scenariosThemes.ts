import { createAgent, createThread, waitForIdle } from "./fixtures.ts";
import { asRecord, getString, optString } from "./json.ts";
import { js, POPUP_OPEN, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";
const BRIEF = 'section[aria-label="Brief"]';

const WATCH_BRIEF = `(() => {
  window.__turnsBeforeBrief = false;
  new MutationObserver(() => {
    if (document.querySelector("article.scroll-mt-6") && !document.querySelector(${js(BRIEF)})) {
      window.__turnsBeforeBrief = true;
    }
  }).observe(document, { subtree: true, childList: true });
})()`;

const skeletonWarnings = (ctx: ScenarioContext) =>
  ctx.page.diagnostics.console
    .map((entry) => entry.text)
    .filter((text) => text.includes("[skullet]"));

// More rows than there are placeholder samples, so the skeleton has to repeat them.
const crowdedReloadWarnings = async (ctx: ScenarioContext) => {
  const { h, fx, page } = ctx;
  for (let i = 0; i < 9; i++) await createAgent(h, fx, `Crowd Agent ${i}`);
  for (let i = 0; i < 11; i++) {
    await waitForIdle(h, await createThread(h, fx, `Crowd thread ${i}`));
  }
  const row = '[aria-labelledby="agents-heading"] li button';
  await page.goto(ctx.url("/"));
  await page.waitForSelector(row, 10_000);
  await Bun.sleep(800);
  page.clearDiagnostics();
  await page.goto(ctx.url("/"));
  await page.waitForSelector(row, 10_000);
  await Bun.sleep(1_500);
  return skeletonWarnings(ctx);
};

const settledRect = async (ctx: ScenarioContext, selector: string) => {
  let last = JSON.stringify(await ctx.page.rect(selector));
  for (let i = 0; i < 20; i += 1) {
    await Bun.sleep(100);
    const next = JSON.stringify(await ctx.page.rect(selector));
    if (next === last) return;
    last = next;
  }
};

const hoverText = async (ctx: ScenarioContext, selector: string) => {
  const { page } = ctx;
  // The issue sheet slides in, so a hover aimed at a link mid-slide lands beside it.
  await settledRect(ctx, selector);
  await page.hover(selector);
  await page.waitFor(POPUP_OPEN, 3_000).catch(() => undefined);
  await Bun.sleep(300);
  const text = await page.eval(
    `[...document.querySelectorAll("[data-open]")].filter((el) => String(el.className).includes("bg-menu")).map((el) => el.innerText).join(" ")`,
  );
  await page.moveAway();
  await Bun.sleep(400);
  return String(text);
};

const lightNarrowDeepLink: Scenario = {
  id: 26,
  name: "Light narrow deep link with a custom thread code",
  run: async (ctx) => {
    const { h, fx, page, check } = ctx;
    await h.apiOk("PATCH", `/api/projects/${fx.projectId}`, { threadCode: "POL" });
    try {
      const { agentId } = await createAgent(h, fx, "Theme Agent");
      const base = `/api/agents/${agentId}/issues`;
      const issue = asRecord(await h.apiOk("POST", base, { title: "Deep linked issue" }), "issue");
      const key = getString(issue, "key", "issue");
      check("Issue keys use the project thread code", /^POL-\d+$/.test(key), key);
      const parent = await createThread(h, fx, "Theme delegation parent");
      await waitForIdle(h, parent);
      const delegation = asRecord(
        await h.apiOk("POST", `/api/threads/${parent}/delegations`, {
          title: "Theme worker",
          brief: "report back",
        }),
        "delegation",
      );
      const workerKey = getString(delegation, "key", "delegation");
      const worker = optString(delegation, "childThreadId") ?? "";
      await waitForIdle(h, worker);
      await h.apiOk("POST", `${base}/${getString(issue, "id", "issue")}/comments`, {
        body: [
          `Done by ${workerKey}.`,
          "Gone: scuttle-issue://00000000-missing and scuttle-thread://00000000-missing",
        ].join("\n\n"),
      });

      await page.goto(ctx.url("/"));
      await page.eval(
        `localStorage.clear(); localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`,
      );
      await page.resize(900, 760);
      page.clearDiagnostics();
      await page.goto(ctx.url(`/issues?issue=${key}`));
      await page.waitForSelector('[aria-label="Close issue"]', 10_000);
      const workerLink = `aside a[href=${js(`/threads/${worker}`)}]`;
      await page.waitForSelector(workerLink, 8_000).catch(() => undefined);
      check("A bare worker key in a comment links to the worker", await page.exists(workerLink));
      check(
        "The deep link opens in the light theme",
        (await page.eval("document.documentElement.dataset.appearance")) === "light",
      );
      const widths = await page.eval(
        "[document.documentElement.scrollWidth, document.documentElement.clientWidth]",
      );
      check(
        "No horizontal page overflow at 900px",
        Array.isArray(widths) && widths[0] === widths[1],
        widths,
      );
      const subtitle = await page.eval(
        `getComputedStyle(document.querySelector('[aria-labelledby="agents-heading"] li button > span:last-child > span:last-child')).fontSize`,
      );
      const labelSize = await page.eval(
        `(() => {
          const probe = document.body.appendChild(document.createElement("span"));
          probe.style.fontSize = "var(--text-label)";
          const size = getComputedStyle(probe).fontSize;
          probe.remove();
          return size;
        })()`,
      );
      check("Sidebar agent subtitle keeps the label text size", subtitle === labelSize, {
        subtitle,
        labelSize,
      });
      const gone = 'aside a[href="/threads/00000000-missing"]';
      const threadCard = await hoverText(ctx, gone);
      check(
        "An unknown thread link says it was not found",
        threadCard.includes("not found"),
        threadCard,
      );
      const issueCard = await hoverText(ctx, 'aside a[href="/issues?issue=Issue"]');
      check(
        "An unknown issue link says it was not found",
        issueCard.includes("not found"),
        issueCard,
      );
      await ctx.shot("drawer");

      await page.addInitScript(WATCH_BRIEF);
      await page.goto(ctx.url(`/threads/${worker}`));
      await page.waitForSelector(BRIEF, 10_000);
      await Bun.sleep(800);
      check(
        "Worker turns never render ahead of the brief card",
        (await page.eval("window.__turnsBeforeBrief")) === false,
      );
      const card = await page.eval(
        `getComputedStyle(document.querySelector(${js(BRIEF)}).lastElementChild).backgroundColor`,
      );
      check("The brief card stands out from the light canvas", card !== "rgb(255, 255, 255)", card);
      await ctx.shot("worker");
      const warnings = skeletonWarnings(ctx);
      check("Cold loads raise no skeleton layout warnings", warnings.length === 0, warnings);
      const crowded = await crowdedReloadWarnings(ctx);
      check("A crowded sidebar reloads without skeleton jumps", crowded.length === 0, crowded);
    } finally {
      await page.eval("localStorage.clear()").catch(() => undefined);
      await h.apiOk("PATCH", `/api/projects/${fx.projectId}`, { threadCode: null });
    }
  },
};

export const THEME_SCENARIOS: ReadonlyArray<Scenario> = [lightNarrowDeepLink];
