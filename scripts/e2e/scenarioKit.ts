import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Driver, Page } from "./cdpDriver.ts";
import type { Fixture } from "./fixtures.ts";
import { type Harness, REPO_ROOT } from "./harness.ts";
import { asRecord, type JsonRecord } from "./json.ts";

export interface Check {
  readonly label: string;
  readonly ok: boolean;
  readonly detail?: string;
}

export type ScenarioStatus = "pass" | "fail" | "error";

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

export interface ScenarioContext {
  readonly h: Harness;
  readonly fx: Fixture;
  readonly page: Page;
  /** A second browser tab; the scenario closes it and checks its diagnostics itself. */
  readonly newPage: () => Promise<Page>;
  readonly check: (label: string, ok: boolean, detail?: unknown) => boolean;
  readonly note: (text: string) => void;
  readonly shot: (name: string) => Promise<void>;
  readonly url: (path: string) => string;
}

export interface Scenario {
  readonly id: number;
  readonly name: string;
  readonly run: (ctx: ScenarioContext) => Promise<void>;
}

export interface RunOptions {
  readonly h: Harness;
  readonly fx: Fixture;
  readonly driver: Driver;
  readonly screenshotsDir: string;
  readonly only: ReadonlySet<number> | null;
  readonly log: (line: string) => void;
}

const IGNORED_NETWORK = [/\/api\/acp-registry\/icons\/scuttle-e2e-fake/];

export const STUB_PR_TITLE = "Fixture PR for hover cards";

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
  page.diagnostics.network
    .filter((failure) => !IGNORED_NETWORK.some((pattern) => pattern.test(failure.url)))
    .map((failure) => `${failure.method} ${failure.url} ${failure.reason}`);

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
    const page = await options.driver.newPage();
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

export const typeInComposer = async (page: Page, text: string) => {
  await page.click(COMPOSER);
  await page.type(text);
};

export const bodyIncludes = (page: Page, text: string, timeoutMs = 10_000) =>
  page.waitFor(`document.body.innerText.includes(${js(text)})`, timeoutMs);

export const repoFileExists = (relative: string) =>
  NodeFS.existsSync(NodePath.join(REPO_ROOT, relative));

export const repoGrep = (pattern: string, relativeDir: string): ReadonlyArray<string> => {
  const result = Bun.spawnSync(["grep", "-rlE", pattern, NodePath.join(REPO_ROOT, relativeDir)], {
    stdout: "pipe",
    stderr: "ignore",
  });
  return result.stdout
    .toString()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => NodePath.relative(REPO_ROOT, line));
};

export const within = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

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
