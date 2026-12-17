import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { AuthGateSeed } from "./authGateSeed.ts";
import type { Driver, Page } from "./cdpDriver.ts";
import type { Fixture } from "./fixtures.ts";
import { type Harness, REPO_ROOT } from "./harness.ts";
import { asRecord, type JsonRecord } from "./json.ts";
import { runawayRenders } from "./runawayRender.ts";

export interface Check {
  readonly label: string;
  readonly ok: boolean;
  readonly detail?: string;
}

type ScenarioStatus = "pass" | "fail" | "error";

export interface ScenarioResult {
  readonly id: number;
  readonly name: string;
  readonly status: ScenarioStatus;
  readonly checks: ReadonlyArray<Check>;
  readonly error?: string;
  readonly notes: ReadonlyArray<string>;
  readonly screenshots: ReadonlyArray<string>;
  readonly consoleErrors: ReadonlyArray<string>;
  readonly networkFailures: ReadonlyArray<string>;
  readonly durationMs: number;
}

export interface Clip {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScenarioContext {
  readonly h: Harness;
  readonly fx: Fixture;
  readonly page: Page;
  /** A second browser tab; the scenario closes it and checks its diagnostics itself. */
  readonly newPage: () => Promise<Page>;
  readonly check: (label: string, ok: boolean, detail?: unknown) => boolean;
  readonly note: (text: string) => void;
  readonly shot: (name: string) => Promise<void>;
  /** A zoomed screenshot of one region, in CSS pixels. */
  readonly zoom: (name: string, clip: Clip, scale: number) => Promise<void>;
  readonly url: (path: string) => string;
}

export interface Scenario {
  readonly id: number;
  readonly name: string;
  /** Scenarios start as a returning guest unless they opt out to see the sign-in gate. */
  readonly authGate?: AuthGateSeed;
  readonly run: (ctx: ScenarioContext) => Promise<void>;
}

interface RunOptions {
  readonly h: Harness;
  readonly fx: Fixture;
  readonly driver: Driver;
  readonly screenshotsDir: string;
  readonly only: ReadonlySet<number> | null;
  readonly log: (line: string) => void;
}

export const STUB_PR_TITLE = "Fixture PR for hover cards";
export const FIXTURE_PR_URL = "https://github.com/scuttle-e2e/fixture/pull/42";
export const COMPOSER_HISTORY_KEY = "scuttle.composerHistory.v1";

/** Answers PR reads for fictional fixture PRs in-page (scenarios 10 and 20), because the isolated HOME has no forge login. */
export const stubPrRead = (page: Page) =>
  page.addInitScript(`(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (!String(input instanceof Request ? input.url : input).endsWith("/api/pull-requests/read")) {
        return real(input, init);
      }
      const { url } = JSON.parse(String(init?.body ?? "{}"));
      const number = Number(String(url).split("/").pop());
      return Response.json({
        forge: "github", repo: "scuttle-e2e/fixture", number, title: ${JSON.stringify(STUB_PR_TITLE)},
        url, state: "open", isDraft: false, headSha: "0000000", headBranch: "e2e/fixture",
        baseBranch: "main", mergeable: "mergeable", passedChecks: 1, failedChecks: 0,
        pendingChecks: 0, checks: [], comments: [], updatedAt: new Date(0).toISOString(),
      });
    };
  })()`);

export const networkFailuresOf = (page: Page): ReadonlyArray<string> =>
  page.diagnostics.network.map((failure) => `${failure.method} ${failure.url} ${failure.reason}`);

const describe = (detail: unknown): string | undefined => {
  if (detail === undefined) return undefined;
  return typeof detail === "string" ? detail : JSON.stringify(detail);
};

export const runScenarios = async (
  scenarios: ReadonlyArray<Scenario>,
  options: RunOptions,
): Promise<ReadonlyArray<ScenarioResult>> => {
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) {
    if (options.only !== null && !options.only.has(scenario.id)) continue;
    const started = Date.now();
    const checks: Check[] = [];
    const screenshots: string[] = [];
    const notes: string[] = [];
    const page = await options.driver.newPage(undefined, undefined, scenario.authGate);
    const slug = `${String(scenario.id).padStart(2, "0")}-${scenario.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
    const ctx: ScenarioContext = {
      h: options.h,
      fx: options.fx,
      page,
      newPage: () => options.driver.newPage(),
      check: (label, ok, detail) => {
        const text = describe(detail);
        checks.push(text === undefined ? { label, ok } : { label, ok, detail: text });
        return ok;
      },
      note: (text) => {
        notes.push(text);
      },
      shot: async (name) => {
        const path = NodePath.join(options.screenshotsDir, `${slug}-${name}.png`);
        try {
          screenshots.push(await page.screenshot(path));
        } catch {}
      },
      zoom: async (name, clip, scale) => {
        const path = NodePath.join(options.screenshotsDir, `${slug}-${name}.png`);
        screenshots.push(await page.screenshotClip(path, clip, scale));
      },
      url: (path) => `${options.h.webUrl ?? options.h.serverUrl}${path}`,
    };
    options.log(`▶ [${scenario.id}] ${scenario.name}`);
    let error: string | undefined;
    try {
      await scenario.run(ctx);
    } catch (err) {
      error = err instanceof Error ? (err.stack ?? err.message) : String(err);
      await ctx.shot("error");
    }
    const runaway = runawayRenders(page);
    if (runaway.length > 0) ctx.check("React never hits a runaway render loop", false, runaway);
    const networkFailures = networkFailuresOf(page);
    const consoleErrors = [...page.consoleErrors()];
    const clean = consoleErrors.length === 0 && networkFailures.length === 0;
    const result: ScenarioResult = {
      id: scenario.id,
      name: scenario.name,
      status: error !== undefined ? "error" : clean && checks.every((c) => c.ok) ? "pass" : "fail",
      checks,
      ...(error === undefined ? {} : { error }),
      notes,
      screenshots,
      consoleErrors,
      networkFailures,
      durationMs: Date.now() - started,
    };
    results.push(result);
    for (const c of checks) {
      options.log(
        `   ${c.ok ? "✓" : "✗"} ${c.label}${c.ok || c.detail === undefined ? "" : ` — ${c.detail}`}`,
      );
    }
    for (const text of notes) options.log(`   · ${text}`);
    if (error !== undefined) options.log(`   ! error: ${error.split("\n")[0]}`);
    options.log(`   ${result.status.toUpperCase()} (${result.durationMs}ms)`);
    await page.close();
  }
  return results;
};

export const COMPOSER = "[data-composer-input]";
export const TABLIST = '[role="tablist"][aria-label="Open sessions"]';
export const TAB = `${TABLIST} [role="tab"]`;

export const js = (value: unknown) => JSON.stringify(value);

export const succeeds = (promise: Promise<unknown>): Promise<boolean> =>
  promise.then(
    () => true,
    () => false,
  );

/** A prompt directive that makes the fake agent call a Scuttle MCP tool. */
export const mcpDirective = (tool: string, args: JsonRecord): string =>
  `[mcp:${tool}|${Buffer.from(JSON.stringify(args)).toString("base64")}]`;

export const POPUP_OPEN = `[...document.querySelectorAll("[data-open]")].some((el) => el.getBoundingClientRect().height > 20 && String(el.className).includes("bg-menu"))`;

export const composerText = async (page: Page): Promise<string> => {
  const value = await page.eval(
    `(document.querySelector(${js(COMPOSER)})?.innerText ?? "").replace(/\\u200b/g, "").trim()`,
  );
  return typeof value === "string" ? value : "";
};

export const openThread = async (ctx: ScenarioContext, threadId: string) => {
  await ctx.page.goto(ctx.url(`/threads/${threadId}`));
  await ctx.page.waitForSelector(COMPOSER, 30_000);
  await Bun.sleep(400);
};

export const navigateClient = async (page: Page, path: string) => {
  const link = await page.pick(`a[href=${js(path)}], [data-thread-id] a[href=${js(path)}]`);
  if (link !== null) {
    await page.click(link);
  } else {
    await page.eval(
      `(() => { history.pushState({}, "", ${js(path)}); dispatchEvent(new PopStateEvent("popstate")); })()`,
    );
  }
  await page.waitFor(`location.pathname === ${js(path)}`, 10_000);
  await page.waitForSelector(COMPOSER, 15_000);
  await Bun.sleep(300);
};

export const clickSidebarThread = async (page: Page, threadId: string) => {
  const row = `li[data-thread-id=${js(threadId)}]`;
  await page.waitForSelector(row, 10_000);
  await page.click(row);
  await page.waitFor(`location.pathname === ${js(`/threads/${threadId}`)}`, 10_000);
  await page.waitForSelector(COMPOSER, 15_000);
  await Bun.sleep(300);
};

export const replaceDraft = async (page: Page, text: string) => {
  await page.click(COMPOSER);
  if ((await composerText(page)) !== "") await page.selectAll();
  await page.type(text);
};

export const typeInComposer = async (page: Page, text: string) => {
  await page.click(COMPOSER);
  await page.type(text);
};

export const bodyIncludes = (page: Page, text: string, timeoutMs = 10_000) =>
  page.waitFor(`document.body.innerText.includes(${js(text)})`, timeoutMs);

export const repoFileExists = (relative: string) =>
  NodeFS.existsSync(NodePath.join(REPO_ROOT, relative));

export const repoGrep = (text: string, relativeDir: string): ReadonlyArray<string> => {
  const cwd = NodePath.join(REPO_ROOT, relativeDir);
  const files = new Bun.Glob("**/*").scanSync({ cwd, onlyFiles: true, dot: true });
  const matches: string[] = [];
  for (const file of files) {
    if (NodeFS.readFileSync(NodePath.join(cwd, file), "utf8").includes(text)) {
      matches.push(NodePath.join(relativeDir, file));
    }
  }

  return matches;
};

export const within = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

export const CREW_ROW_REM = 1.75;

/** A rem length in CSS px at the page's current root font size, so size checks follow UI scale. */
export const remToPx = async (page: Page, rem: number): Promise<number> =>
  rem *
  Number.parseFloat(String(await page.eval("getComputedStyle(document.documentElement).fontSize")));

export const tabCount = (ctx: ScenarioContext) => ctx.page.count(TAB);

export const openThreadsAsTabs = async (ctx: ScenarioContext, ids: ReadonlyArray<string>) => {
  const [first, ...rest] = ids;
  if (first === undefined) return;
  await openThread(ctx, first);
  for (const id of rest) await clickSidebarThread(ctx.page, id);
};

const MIN_TOUCH_PX = 44;

export const hitBox = (selector: string) => `(() => {
  const el = document.querySelector(${js(selector)});
  if (!el) return null;
  const box = el.getBoundingClientRect();
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  // Pointers land on whole pixels; a half-pixel sample can fall in a neighbour's fractional overlap.
  const hits = (x, y) => {
    const at = document.elementFromPoint(Math.min(Math.max(Math.floor(x), 0.5), innerWidth - 0.5), Math.floor(y));
    return at !== null && (at === el || el.contains(at));
  };
  const reach = (dx, dy) => { let n = 0; while (n < 60 && hits(cx + dx * (n + 0.5), cy + dy * (n + 0.5))) n += 1; return n; };
  return { width: reach(-1, 0) + reach(1, 0), height: reach(0, -1) + reach(0, 1), left: box.left, right: box.right };
})()`;

export const checkTouchTarget = async (ctx: ScenarioContext, label: string, selector: string) => {
  const box = asRecord(await ctx.page.eval(hitBox(selector)), "hitBox");
  ctx.check(label, Number(box.width) >= MIN_TOUCH_PX && Number(box.height) >= MIN_TOUCH_PX, box);
};

export const PROJECT_CODE_INPUT = '[role="dialog"] input[placeholder="SCUT"]';

export const openProjectSetup = async (ctx: ScenarioContext) => {
  await ctx.page.goto(ctx.url("/settings/projects"));
  await ctx.page.waitFor(
    `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Setup")`,
    20_000,
  );
  const setup = await ctx.page.pick("button", { text: "Setup", exact: true });
  if (setup === null) throw new Error("Project Setup button not found");
  await ctx.page.click(setup);
  await ctx.page.waitForSelector(PROJECT_CODE_INPUT, 5_000);
};

export const CHECKOUT = '[aria-label^="Checkout:"]';
export const CHECKOUT_POPUP = '[aria-label="Checkout and branch"]';
export const LOCATION = '[aria-label^="Location:"]';
export const LOCATION_POPUP = '[aria-label="Thread location"]';
export const WORKTREE_LOCATION = `${LOCATION}[aria-label*=", worktree"]`;
export const LOCAL_LOCATION = `${LOCATION}[aria-label*=", local checkout"]`;

export type LocationTab = "Local" | "Worktree";
export type RowSection = "Worktrees" | "Start a worktree from" | "Branches" | "Local checkout";

export const locationFilter = (popup: string) => `${popup} input[data-location-filter]`;
export const locationTabs = (popup: string) =>
  `${popup} [role="radiogroup"][aria-label="Location"]`;
export const worktreeForm = (popup: string) => `${popup} form[aria-label="New worktree"]`;

export const openLocation = async (page: Page) => {
  await page.waitForGone(LOCATION_POPUP, 10_000);
  await page.click(LOCATION);
  await page.waitForSelector(LOCATION_POPUP, 5_000);
  await Bun.sleep(250);
};

/** Waits until a popup's finite animations (a height morph, a content settle) have finished, so clicks land where rows rest. Two frames first, so a morph that the last input will start has started. */
export const waitForStill = async (page: Page, popup: string) => {
  await page.eval(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  await page.waitFor(
    `(document.querySelector(${js(popup)})?.getAnimations({ subtree: true }) ?? []).every((a) => a.effect?.getTiming().iterations === Infinity)`,
    5_000,
  );
};

/** The popover row titled or subtitled `name`; pass a section when two sections list the same name. */
const rowExpression = (popup: string, name: string, section?: RowSection) => `(() => {
  const section = ${js(section ?? null)};
  const heading = (row) =>
    document.getElementById(row.closest('[role="group"]')?.getAttribute("aria-labelledby") ?? "")?.textContent;
  return [...document.querySelectorAll(${js(`${popup} button[data-row-main]`)})].find(
    (row) =>
      (section === null || heading(row) === section) &&
      [...row.querySelectorAll("[title]")].some((el) => el.getAttribute("title") === ${js(name)}),
  );
})()`;

export const rowText = async (page: Page, popup: string, name: string, section?: RowSection) =>
  String(await page.eval(`${rowExpression(popup, name, section)}?.textContent ?? ""`));

export const findRow = async (page: Page, popup: string, name: string, section?: RowSection) => {
  const row = rowExpression(popup, name, section);
  await page.waitFor(`${row} !== undefined`, 8_000);
  await waitForStill(page, popup);
  const mark = await page.eval(
    `(() => { const el = ${row}; el.dataset.e2eRow ??= crypto.randomUUID(); return el.dataset.e2eRow; })()`,
  );
  return `[data-e2e-row=${js(mark)}]`;
};

export const clickRow = async (page: Page, popup: string, name: string, section?: RowSection) => {
  const row = await findRow(page, popup, name, section);
  await page.waitFor(`document.querySelector(${js(row)})?.disabled === false`, 8_000);
  await page.click(row);
};

export const rowActions = async (
  page: Page,
  popup: string,
  name: string,
  section?: RowSection,
): Promise<ReadonlyArray<string>> => {
  const row = await findRow(page, popup, name, section);
  const labels = await page.eval(
    `[...document.querySelector(${js(row)}).parentElement.querySelectorAll("button:not([data-row-main])")].map((el) => el.getAttribute("aria-label") ?? "")`,
  );
  return Array.isArray(labels) ? labels.map(String) : [];
};

/** Row actions only show on hover or focus, so hovering the row comes before clicking one. */
export const clickRowAction = async (
  page: Page,
  popup: string,
  name: string,
  action: string,
  section?: RowSection,
) => {
  await page.hover(await findRow(page, popup, name, section));
  const button = `${popup} button[aria-label=${js(action)}]`;
  await page.waitFor(`document.querySelector(${js(button)})?.checkVisibility() === true`, 5_000);
  await page.click(button);
};

export const chooseLocationTab = async (page: Page, popup: string, tab: LocationTab) => {
  const radios = `${locationTabs(popup)} [role="radio"]`;
  const radio = await page.pick(radios, { text: tab });
  if (radio === null) throw new Error(`Location tab "${tab}" not found`);
  await page.click(radio);
  await page.waitFor(
    `document.querySelector(${js(radio)})?.getAttribute("aria-checked") === "true"`,
    5_000,
  );
};

export const filterRows = async (page: Page, popup: string, query: string) => {
  await page.focus(locationFilter(popup));
  await page.selectAll();
  await page.type(query);
  await waitForStill(page, popup);
};

export const openWorktreeForm = async (page: Page, popup: string) => {
  const footer = await page.pick(`${popup} button`, { text: "New worktree…" });
  if (footer === null) throw new Error('The popover has no "New worktree…" button');
  await page.waitFor(`document.querySelector(${js(footer)})?.disabled === false`, 8_000);
  await waitForStill(page, popup);
  await page.click(footer);
  await page.waitForSelector(`${worktreeForm(popup)} input`, 5_000);
  await waitForStill(page, popup);
};

/** Hands the thread off to a new worktree branch from the open location popover, starting from local HEAD and keeping the form's default of bringing uncommitted changes. */
export const moveToNewWorktree = async (page: Page, branch: string) => {
  await openWorktreeForm(page, LOCATION_POPUP);
  const form = worktreeForm(LOCATION_POPUP);
  await page.focus(`${form} input`);
  await page.selectAll();
  await page.type(branch);

  const origin = `${form} [role="switch"][aria-label^="Start from origin/"]`;
  const originOn = await page.eval(
    `document.querySelector(${js(origin)})?.getAttribute("aria-checked") === "true"`,
  );
  if (originOn === true) await page.click(origin);
  await page.click(`${form} button[type="submit"]`);
};

export const openCheckout = async (page: Page) => {
  if (await page.exists(CHECKOUT_POPUP)) return;
  await page.click(CHECKOUT);
  await page.waitForSelector(CHECKOUT_POPUP, 5_000);
  await Bun.sleep(200);
};

export const closeCheckout = async (page: Page) => {
  await page.press("Escape");
  await page.waitForGone(CHECKOUT_POPUP, 5_000);
};

/** Filters the open checkout popover to a base branch and starts the new worktree from it. */
export const pickBaseBranch = async (page: Page, branch: string) => {
  await filterRows(page, CHECKOUT_POPUP, branch);
  await clickRow(page, CHECKOUT_POPUP, branch, "Start a worktree from");
  await page.waitForGone(CHECKOUT_POPUP, 5_000);
};
