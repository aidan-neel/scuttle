import { js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";
const WIDTH_KEY = "scuttle.pulls-detail-width.v2";
const PANE = "[data-pull-detail]";
const ROW = "[data-pull-row]";
const HANDLE = '[role="separator"][aria-label="Resize pull request details"]';
const TITLE = "#pull-detail-title";

const known = (passed: number, failed: number, pending: number, review: string) => ({
  kind: "known",
  checks: { passed, failed, pending },
  mergeable: failed > 0 ? "conflicting" : "mergeable",
  review,
  additions: 412 + passed * 37,
  deletions: 96 + failed * 11,
  changedFiles: 7 + pending,
});

const PULLS = [
  {
    number: 231,
    title: "Polish round 6: lead face, settings return, card close cap and tray chips",
    isDraft: false,
    author: "aidan-neel",
    headBranch: "t3/polish-round-6",
    status: known(14, 0, 0, "approved"),
  },
  {
    number: 229,
    title: "Rebuild the dithered home backdrops on dithercn fields",
    isDraft: false,
    author: "scuttle-bot",
    headBranch: "feat/dithered-backdrops",
    status: known(9, 0, 3, "review-required"),
  },
  {
    number: 227,
    title: "Hand the crew row over in place and clip the face to its squircle",
    isDraft: false,
    author: "aidan-neel",
    headBranch: "fix/crew-row-handover",
    status: known(11, 2, 0, "changes-requested"),
  },
  {
    number: 224,
    title: "Stream tool output into the transcript without layout jumps",
    isDraft: false,
    author: "scuttle-bot",
    headBranch: "perf/stream-tool-output",
    status: known(6, 0, 0, "review-required"),
  },
  {
    number: 219,
    title: "Draft: explore a split-pane diff viewer for long reviews",
    isDraft: true,
    author: "aidan-neel",
    headBranch: "spike/split-diff",
    status: { kind: "unknown" },
  },
].map((pull, index) => ({
  ...pull,
  url: `https://github.com/scuttle-e2e/fixture/pull/${pull.number}`,
  state: "open",
  baseBranch: "main",
  updatedAt: new Date(Date.UTC(2026, 11, 7, 9 - index)).toISOString(),
}));

const CHECK_NAMES = [
  "build (ubuntu-latest)",
  "build (windows-latest)",
  "typecheck",
  "lint",
  "test (web)",
  "test (server)",
  "rust: clippy",
  "rust: test",
  "e2e: scenarios 1-40",
  "e2e: scenarios 41-80",
  "desktop: bundle",
  "CodeQL",
];

const COMMENTS = [
  {
    id: "review:1",
    author: "coderabbit",
    body: "The resize handle keeps pointer capture through the drag, so fast flicks past the window edge still end cleanly. Nice.",
    createdAt: "2026-12-07T07:12:00.000Z",
  },
  {
    id: "inline:2",
    author: "aidan-neel",
    body: "Can we keep the list usable at 1280? It felt cramped when the pane took most of the row.",
    path: "apps/web/src/components/pulls/pullDetailWidth.ts",
    line: 14,
    createdAt: "2026-12-07T08:40:00.000Z",
  },
];

const STUB_PULLS = `(() => {
  const pulls = ${JSON.stringify(PULLS)};
  const checkNames = ${JSON.stringify(CHECK_NAMES)};
  const comments = ${JSON.stringify(COMMENTS)};
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/git/pull-requests") && (init?.method ?? "GET") === "GET") {
      return Response.json({ forge: "github", authSource: "gh-cli", repo: "scuttle-e2e/fixture", items: pulls });
    }
    if (url.endsWith("/api/pull-requests/read")) {
      const { number } = JSON.parse(String(init?.body ?? "{}"));
      const pull = pulls.find((item) => item.number === number) ?? pulls[0];
      const known = pull.status.kind === "known" ? pull.status.checks : { passed: 0, failed: 0, pending: 0 };
      const statuses = [
        ...Array(known.failed).fill("failed"),
        ...Array(known.pending).fill("pending"),
        ...Array(known.passed).fill("passed"),
      ];
      return Response.json({
        forge: "github", repo: "scuttle-e2e/fixture", number: pull.number, title: pull.title,
        url: pull.url, state: "open", isDraft: pull.isDraft, headSha: "0000000",
        headBranch: pull.headBranch, baseBranch: "main", mergeable: "mergeable",
        passedChecks: known.passed, failedChecks: known.failed, pendingChecks: known.pending,
        checks: statuses.map((status, index) => ({ name: checkNames[index % checkNames.length], status })),
        comments: pull.number === 227 ? comments : [],
        updatedAt: pull.updatedAt,
      });
    }
    return real(input, init);
  };
})()`;

const paneWidth = async (ctx: ScenarioContext): Promise<number> =>
  (await ctx.page.rect(PANE))?.width ?? 0;

const rowKey = (index: number) =>
  `document.querySelectorAll(${js(ROW)})[${index}]?.dataset.pullKey ?? ""`;

const openPulls = async (ctx: ScenarioContext, search = "") => {
  await ctx.page.goto(ctx.url(`/pulls${search}`));
  await ctx.page.waitForSelector(ROW, 15_000);
};

const sampleWidths = (ctx: ScenarioContext, durationMs: number) =>
  ctx.page.eval(`(() => {
    const widths = [];
    window.__pullWidths = widths;
    const until = performance.now() + ${durationMs};
    const tick = () => {
      widths.push(Math.round(document.querySelector(${js(PANE)})?.getBoundingClientRect().width ?? 0));
      if (performance.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);

const sampledWidths = async (ctx: ScenarioContext): Promise<ReadonlyArray<number>> => {
  const value = await ctx.page.eval("window.__pullWidths ?? []");
  return Array.isArray(value) ? value.filter((item) => typeof item === "number") : [];
};

const openAndSwitch = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await sampleWidths(ctx, 600);
  await page.click(ROW);
  await Bun.sleep(700);
  const opening = await sampledWidths(ctx);
  const final = await paneWidth(ctx);
  const mid = opening.filter((width) => width > 0 && width < final - 8);
  check("The detail sidebar opens at the larger default width", Math.abs(final - 600) <= 2, final);
  check("The sidebar widens over several frames as it opens", mid.length >= 3, opening);
  await ctx.shot("obsidian-open");

  await page.eval(`void (window.__pullPane = document.querySelector(${js(PANE)}))`);
  const second = String(await page.eval(rowKey(2)));
  await page.click(`[data-pull-key=${js(second)}]`);
  await page.waitFor(`document.querySelector(${js(TITLE)})?.textContent.includes("crew row")`);
  check(
    "Switching pull requests keeps the same sidebar shell",
    (await page.eval(`window.__pullPane === document.querySelector(${js(PANE)})`)) === true,
  );
  check("Switching keeps the sidebar width", Math.abs((await paneWidth(ctx)) - final) <= 1);
  await page.waitForSelector('[aria-labelledby="pull-comments-heading"]', 5_000);
  await Bun.sleep(400);
  await ctx.shot("obsidian-switched");
};

const dragWider = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const handle = await page.rect(HANDLE);
  if (handle === null) {
    check("The resize handle is on screen", false);
    return;
  }
  const start = await paneWidth(ctx);
  const from = { x: handle.x + handle.width / 2, y: handle.y + 200 };
  await page.drag(from, { x: from.x - 220, y: from.y }, 10);
  await Bun.sleep(80);
  const dragged = await paneWidth(ctx);
  const max = Number(await page.eval(`document.querySelector(${js(HANDLE)}).ariaValueMax`));
  check(
    "Dragging the handle widens the sidebar 1:1",
    Math.abs(dragged - Math.min(start + 220, max)) <= 2,
    { start, dragged, max },
  );
  check(
    "The dragged width persists",
    Number(await page.eval(`localStorage.getItem(${js(WIDTH_KEY)})`)) === Math.round(dragged),
  );
  await ctx.shot("drag-resized-wide");
};

const escapeCloses = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  const selected = String(
    await page.eval(`document.querySelector("[data-pull-row][aria-current]")?.dataset.pullKey`),
  );
  await page.focus('[aria-label="Close pull request details"]');
  await sampleWidths(ctx, 600);
  await page.press("Escape");
  await page.waitForGone(PANE, 3_000);
  const closing = (await sampledWidths(ctx)).filter((width) => width > 0);
  check("The sidebar narrows over several frames as it closes", closing.length >= 3, closing);
  check(
    "Escape returns focus to the selected row",
    (await page.eval("document.activeElement?.dataset.pullKey")) === selected,
    selected,
  );
};

const daylight = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "daylight" }))`);
  await page.eval(`localStorage.removeItem(${js(WIDTH_KEY)})`);
  const key = String(await page.eval(rowKey(0)));
  await openPulls(ctx, `?pr=${encodeURIComponent(key)}`);
  await page.waitForSelector(TITLE, 10_000);
  await Bun.sleep(700);
  check(
    "Daylight renders the light appearance",
    (await page.eval("document.documentElement.dataset.appearance")) === "light",
  );
  await ctx.shot("daylight-open");
};

const narrow = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.resize(1024, 768);
  await Bun.sleep(300);
  check(
    "At 1024px the detail fills the page with a back link",
    await page.exists("[data-pull-back]"),
  );
  const widths = await page.eval(
    "[document.documentElement.scrollWidth, document.documentElement.clientWidth]",
  );
  check(
    "No horizontal page overflow at 1024px",
    Array.isArray(widths) && widths[0] === widths[1],
    widths,
  );
  await ctx.shot("daylight-1024");
};

const reducedMotion = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await page.resize(1440, 900);
  await page.emulateReducedMotion(true);
  await page.eval(`localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" }))`);
  await openPulls(ctx);
  await sampleWidths(ctx, 300);
  await page.click(ROW);
  await Bun.sleep(400);
  const widths = (await sampledWidths(ctx)).filter((width) => width > 0);
  const final = await paneWidth(ctx);
  check(
    "Reduced motion opens the sidebar at full width at once",
    widths.every((width) => Math.abs(width - final) <= 1),
    widths,
  );
  await page.emulateReducedMotion(false);
};

const pullsSidebar: Scenario = {
  id: 80,
  name: "Pull request detail sidebar size, motion and themes",
  run: async (ctx) => {
    await ctx.page.addInitScript(STUB_PULLS);
    await ctx.page.goto(ctx.url("/"));
    await ctx.page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" })); localStorage.removeItem(${js(WIDTH_KEY)})`,
    );
    await openPulls(ctx);
    await openAndSwitch(ctx);
    await dragWider(ctx);
    await escapeCloses(ctx);
    await daylight(ctx);
    await narrow(ctx);
    await reducedMotion(ctx);
  },
};

export const PULLS_SIDEBAR_SCENARIOS: ReadonlyArray<Scenario> = [pullsSidebar];
