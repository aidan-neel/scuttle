import { asBoolean, getNumber, records } from "./json.ts";
import { js, type Scenario, type ScenarioContext } from "./scenarioKit.ts";

const THEME_KEY = "scuttle.preferences.v1";
const WIDTH_KEY = "scuttle.pulls-detail-width.v2";
const PANE = "[data-pull-detail]";
const ROW = "[data-pull-row]";
const HANDLE = '[role="separator"][aria-label="Resize pull request details"]';
const SIGN_IN = 'section[aria-label="Sign in to GitHub"]';
const TITLE = "#pull-detail-title";
const LONG_BASE = "release/customer-portal/2026-q4-enterprise-rollout-hardening";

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
  baseBranch: pull.number === 224 ? LONG_BASE : "main",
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

/** The sign-in status lands well after the list, as it does when the server has to ask for it. */
const SIGN_IN_DELAY_MS = 600;

const STUB_PULLS = `(() => {
  const pulls = ${JSON.stringify(PULLS)};
  const checkNames = ${JSON.stringify(CHECK_NAMES)};
  const comments = ${JSON.stringify(COMMENTS)};
  const real = window.fetch.bind(window);
  const signIn = [{
    forge: "github", connected: false, authSource: "none", host: "github.com", username: null,
    displayName: null, avatarUrl: null, scopes: [], cliInstalled: false, cliVersion: null,
    cliAuthenticated: false, hasStoredCredential: false, oauthAvailable: false,
  }];
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/git/pull-requests") && (init?.method ?? "GET") === "GET") {
      return Response.json({ forge: "github", authSource: "gh-cli", repo: "scuttle-e2e/fixture", items: pulls });
    }
    if (url.endsWith("/api/git/forges")) {
      await new Promise((resolve) => setTimeout(resolve, ${SIGN_IN_DELAY_MS}));
      return Response.json(signIn);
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

const rowKey = (number: number) =>
  `[...document.querySelectorAll(${js(ROW)})].find(row =>
    row.querySelector("[data-pull-number]")?.textContent.trim() === "#${number}"
  )?.dataset.pullKey ?? ""`;

const openPulls = async (ctx: ScenarioContext, search = "") => {
  await ctx.page.goto(ctx.url(`/pulls${search}`));
  await ctx.page.waitForSelector(ROW, 15_000);
};

const rowTop = async (ctx: ScenarioContext) => (await ctx.page.rect(ROW))?.y;

const rowsHoldStill = async (ctx: ScenarioContext) => {
  const shown = await rowTop(ctx);
  await ctx.page.waitForSelector(SIGN_IN, 5_000);
  const settled = await rowTop(ctx);
  ctx.check("The sign-in panel never pushes rows already on screen", shown === settled, {
    shown,
    settled,
  });
};

interface Frame {
  readonly width: number;
  readonly panes: number;
  readonly handle: boolean;
  readonly bodies: number;
  readonly opacity: number;
}

const sampleFrames = (ctx: ScenarioContext, durationMs: number) =>
  ctx.page.eval(`(() => {
    const frames = [];
    window.__pullFrames = frames;
    const until = performance.now() + ${durationMs};
    const tick = () => {
      const pane = document.querySelector(${js(PANE)});
      const bodies = [...(pane?.querySelectorAll("[data-pull-body]") ?? [])];
      frames.push({
        width: Math.round(pane?.getBoundingClientRect().width ?? 0),
        panes: document.querySelectorAll(${js(PANE)}).length,
        handle: document.querySelector(${js(HANDLE)}) !== null,
        bodies: bodies.length,
        opacity: bodies.reduce((sum, body) => sum + Number(getComputedStyle(body).opacity), 0),
      });
      if (performance.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);

const sampledFrames = async (ctx: ScenarioContext): Promise<ReadonlyArray<Frame>> =>
  records(await ctx.page.eval("window.__pullFrames ?? []"), "frames").map((frame) => ({
    width: getNumber(frame, "width", "frame"),
    panes: getNumber(frame, "panes", "frame"),
    handle: asBoolean(frame["handle"], "frame.handle"),
    bodies: getNumber(frame, "bodies", "frame"),
    opacity: getNumber(frame, "opacity", "frame"),
  }));

const widthsOf = (frames: ReadonlyArray<Frame>) =>
  frames.map((frame) => frame.width).filter((width) => width > 0);

const openAndSwitch = async (ctx: ScenarioContext) => {
  const { page, check } = ctx;
  await sampleFrames(ctx, 600);
  await page.click(ROW);
  await Bun.sleep(700);
  const opening = await sampledFrames(ctx);
  const final = await paneWidth(ctx);
  const mid = opening.filter((frame) => frame.width > 0 && frame.width < final - 8);
  check("The detail sidebar opens at the larger default width", Math.abs(final - 600) <= 2, final);
  check("The sidebar widens over several frames as it opens", mid.length >= 3, widthsOf(opening));
  check(
    "The resize handle waits until the sidebar has opened",
    mid.every((frame) => !frame.handle) && (await page.exists(HANDLE)),
  );
  await ctx.shot("obsidian-open");

  await page.eval(`void (window.__pullPane = document.querySelector(${js(PANE)}))`);
  const second = String(await page.eval(rowKey(227)));
  await sampleFrames(ctx, 400);
  await page.click(`[data-pull-key=${js(second)}]`);
  await page.waitFor(`document.querySelector(${js(TITLE)})?.textContent.includes("crew row")`);
  await Bun.sleep(450);
  const switching = (await sampledFrames(ctx)).filter((frame) => frame.bodies > 0);
  check(
    "The outgoing body stays while the incoming one fades in",
    switching.some((frame) => frame.bodies === 2),
    switching.map((frame) => frame.bodies),
  );
  check(
    "The sidebar never goes blank while switching",
    switching.every((frame) => frame.opacity >= 0.8),
    switching.map((frame) => Number(frame.opacity.toFixed(2))),
  );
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
  await sampleFrames(ctx, 600);
  await page.press("Escape");
  await page.waitForGone(PANE, 3_000);
  const closing = widthsOf(await sampledFrames(ctx));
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
  const key = String(await page.eval(rowKey(231)));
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
  await page.focus('[aria-label="Close pull request details"]');
  await sampleFrames(ctx, 400);
  await page.resize(1024, 768);
  await Bun.sleep(450);
  const frames = await sampledFrames(ctx);
  check(
    "Crossing the breakpoint never shows two detail panes",
    frames.every((frame) => frame.panes <= 1),
    frames.map((frame) => frame.panes),
  );
  check(
    "Focus moves to the back link when the layout stacks",
    (await page.eval("document.activeElement?.hasAttribute('data-pull-back')")) === true,
  );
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
  const longBase = String(await page.eval(rowKey(224)));
  await sampleFrames(ctx, 300);
  await page.click(`[data-pull-key=${js(longBase)}]`);
  await Bun.sleep(400);
  const final = await paneWidth(ctx);
  const opening = widthsOf(await sampledFrames(ctx));
  check(
    "Reduced motion opens the sidebar at full width at once",
    opening.every((width) => Math.abs(width - final) <= 1),
    opening,
  );
  const overflow = await page.eval(
    `(() => { const body = document.querySelector("[data-pull-body]"); return body.scrollWidth - body.clientWidth; })()`,
  );
  check("A long base branch does not scroll the body sideways", overflow === 0, overflow);

  await page.focus('[aria-label="Close pull request details"]');
  await sampleFrames(ctx, 300);
  await page.press("Escape");
  await Bun.sleep(350);
  const closing = widthsOf(await sampledFrames(ctx));
  check(
    "Reduced motion closes the sidebar at once",
    closing.every((width) => Math.abs(width - final) <= 1) && !(await page.exists(PANE)),
    closing,
  );
  await page.emulateReducedMotion(false);
};

const pullsSidebar: Scenario = {
  id: 81,
  name: "Pull request detail sidebar size, motion and themes",
  run: async (ctx) => {
    await ctx.page.addInitScript(STUB_PULLS);
    await ctx.page.goto(ctx.url("/"));
    await ctx.page.eval(
      `localStorage.setItem(${js(THEME_KEY)}, JSON.stringify({ theme: "obsidian" })); localStorage.removeItem(${js(WIDTH_KEY)})`,
    );
    await openPulls(ctx);
    await rowsHoldStill(ctx);
    await openAndSwitch(ctx);
    await dragWider(ctx);
    await escapeCloses(ctx);
    await daylight(ctx);
    await narrow(ctx);
    await reducedMotion(ctx);
  },
};

export const PULLS_SIDEBAR_SCENARIOS: ReadonlyArray<Scenario> = [pullsSidebar];
