import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { Driver } from "./cdpDriver.ts";
import { resolveBundleLayout } from "./desktopBundle.ts";
import { type DogfoodRuntime, runDogfood } from "./dogfoodAgent.ts";
import { setupFixture } from "./fixtures.ts";
import { startHarness, type WebMode } from "./harness.ts";
import { runScenarios, type ScenarioResult } from "./scenarioKit.ts";
import { SCENARIOS } from "./scenarios.ts";
import { parseShard, selectShard } from "./shard.ts";
import { runSteerLive } from "./steerLive.ts";

const USAGE = `Usage: bun scripts/e2e/run.ts [--scenarios] [--dogfood] [--steer] [options]

  --scenarios               Run the UI/API scenario suite against an isolated Scuttle
  --dogfood                 Drive a real agent inside an isolated Scuttle (see dogfoodAgent.ts)
  --steer                   Steer a real agent mid-run from Chromium (see steerLive.ts)
  --screenshots-dir <dir>   Where to write screenshots + report.json (default: tmp dir)
  --only <ids>              Comma-separated scenario ids, e.g. --only 1,4,11
  --shard <i/N>             Run shard i of N (round-robin over scenario ids); not with --only
  --list-scenarios          Print the scenarios --only/--shard select and exit without Chromium
  --retries <n>             Re-run each failed scenario up to n times on a fresh harness (default: 0)
  --web <vite|dist>         Serve the live tree through Vite (default) or apps/web/dist
  --desktop-bundle <dir>    Run the server and web assets of this compiled desktop bundle
  --keep-temp               Keep the isolated temp DB/data/home for inspection
  --project <path>          Dogfood: project to point the agent at (default: repo root)
  --rounds <n>              Dogfood: number of polish rounds (default: 1)
  --model <slug>            Dogfood and steer: model slug (default: claude-opus-5-5)
  --effort <level>          Dogfood and steer: effort level (default: high)
  --task <text>             Dogfood: extra task text appended to every round
  --allow-pr                Dogfood: let the worker push and open a draft PR (outward-facing!)
  --round-timeout <min>     Dogfood: minutes to wait for each round to settle (default: 45)
  --runtime <local|worktree> Dogfood: where the agent starts (default: worktree). local adds a
                            first round that dirties the checkout and calls scuttle_worktree_handoff;
                            point --project at a disposable clone when using it
  --thread-code <CODE>      Dogfood: project thread code (keys issues and workers)
  --setup-script <sh>       Dogfood: worktree setup script (default: bun install + web build)
  --prompt-file <path>      Dogfood: send only this prompt (one turn) instead of the rounds
`;

const log = (line: string) => process.stdout.write(`${line}\n`);

const parseWeb = (value: string | undefined, desktopBundle: string | undefined): WebMode => {
  if (desktopBundle !== undefined) {
    if (value !== undefined) throw new Error("Pass either --web or --desktop-bundle, not both.");
    return resolveBundleLayout(NodePath.resolve(desktopBundle));
  }
  if (value === undefined || value === "vite") return "vite";
  if (value === "dist") return "dist";
  throw new Error(`--web must be vite or dist (got ${value})`);
};

const parseRuntime = (value: string | undefined): DogfoodRuntime => {
  if (value === undefined || value === "worktree") return "worktree";
  if (value === "local") return "local";
  throw new Error(`--runtime must be local or worktree (got ${value})`);
};

const parseOnly = (value: string | undefined): ReadonlySet<number> | null => {
  if (value === undefined) return null;
  const ids = value.split(",").map((part) => Number.parseInt(part.trim(), 10));
  if (ids.some((id) => !Number.isFinite(id))) throw new Error(`Invalid --only value: ${value}`);
  return new Set(ids);
};

const selectScenarioIds = (
  only: string | undefined,
  shard: string | undefined,
): ReadonlySet<number> | null => {
  if (shard === undefined) return parseOnly(only);
  if (only !== undefined) throw new Error("Pass either --only or --shard, not both.");

  const ids = [...new Set(SCENARIOS.map((scenario) => scenario.id))];

  return new Set(selectShard(ids, parseShard(shard)));
};

export const summarize = (results: ReadonlyArray<ScenarioResult>) => {
  log("\n=== Scenario summary ===");
  for (const r of results) {
    const failed = r.checks.filter((c) => !c.ok).length;
    const label = r.status === "pass" ? "PASS " : r.status === "fail" ? "FAIL " : "ERROR";
    log(
      `${label} [${String(r.id).padStart(2)}] ${r.name} (${r.checks.length - failed}/${r.checks.length} checks)`,
    );
    if (r.consoleErrors.length > 0)
      log(
        `        console errors: ${r.consoleErrors.length} (first: ${r.consoleErrors[0]?.slice(0, 160)})`,
      );
    if (r.networkFailures.length > 0)
      log(`        network failures: ${r.networkFailures.slice(0, 3).join(" | ")}`);
  }
  const passed = results.filter((r) => r.status === "pass").length;
  log(`\n${passed}/${results.length} scenarios passed`);
};

const parseRetries = (value: string | undefined) => {
  if (value === undefined) return 0;
  const retries = Number(value);
  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error(`--retries must be a whole number of 0 or more (got ${value})`);
  }

  return retries;
};

/**
 * Re-runs failed scenarios on a fresh harness. A retried scenario only passes if that whole
 * attempt passes, and every retry is logged so a flaky scenario stays visible.
 */
export const withRetries = async (
  first: ReadonlyArray<ScenarioResult>,
  retries: number,
  run: (only: ReadonlySet<number>) => Promise<ReadonlyArray<ScenarioResult>>,
) => {
  let results = first;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const failed = results.filter((r) => r.status !== "pass").map((r) => r.id);
    if (failed.length === 0) break;

    log(`\n=== Retry ${attempt}/${retries}: scenarios ${failed.join(", ")} ===`);
    const retried = new Map((await run(new Set(failed))).map((r) => [r.id, r]));
    results = results.map((r) => retried.get(r.id) ?? r);
    for (const id of failed) {
      const status = retried.get(id)?.status ?? "missing";
      log(`RETRY [${String(id).padStart(2)}] attempt ${attempt + 1}: ${status}`);
    }
  }

  return results;
};

/** A cold Chromium on a busy host can take longer than CDP's Page.navigate timeout to commit its first page. */
const warmUp = async (driver: Driver, url: string) => {
  const page = await driver.newPage();
  const started = Date.now();
  try {
    await page.goto(url);
  } catch {
    await page.waitFor("document.readyState === 'complete'", 30_000).catch(() => undefined);
  } finally {
    await page.close();
  }
  log(`browser warm-up took ${Date.now() - started}ms`);
};

export const runScenarioSuite = async (options: {
  readonly web: WebMode;
  readonly keepTemp: boolean;
  readonly only: ReadonlySet<number> | null;
  readonly screenshotsDir: string;
}): Promise<ReadonlyArray<ScenarioResult>> => {
  if (Driver.available() === null) throw new Error("No Chromium found; set SCUTTLE_CHROMIUM_PATH.");
  const h = await startHarness({
    web: options.web,
    home: "isolated",
    startupProbes: false,
    keepTemp: options.keepTemp,
    log,
  });
  const driver = Driver.launch();
  try {
    const fx = await setupFixture(h);
    log(`fixture repo ${fx.repoDir}, fake provider ${fx.model.providerId}`);
    await warmUp(driver, `${h.webUrl ?? h.serverUrl}/`);
    return await runScenarios(SCENARIOS, {
      h,
      fx,
      driver,
      screenshotsDir: options.screenshotsDir,
      only: options.only,
      log,
    });
  } finally {
    try {
      await driver.close();
    } finally {
      await h.stop();
    }
  }
};

export const main = async (argv: ReadonlyArray<string>): Promise<number> => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      scenarios: { type: "boolean", default: false },
      dogfood: { type: "boolean", default: false },
      steer: { type: "boolean", default: false },
      "screenshots-dir": { type: "string" },
      only: { type: "string" },
      shard: { type: "string" },
      "list-scenarios": { type: "boolean", default: false },
      retries: { type: "string" },
      web: { type: "string" },
      "desktop-bundle": { type: "string" },
      "keep-temp": { type: "boolean", default: false },
      project: { type: "string" },
      rounds: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      task: { type: "string" },
      "allow-pr": { type: "boolean", default: false },
      "round-timeout": { type: "string" },
      runtime: { type: "string" },
      "thread-code": { type: "string" },
      "setup-script": { type: "string" },
      "prompt-file": { type: "string" },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.help || (!values.scenarios && !values.dogfood && !values.steer)) {
    log(USAGE);
    return values.help ? 0 : 2;
  }

  const selected = selectScenarioIds(values.only, values.shard);
  if (values["list-scenarios"]) {
    const listed = SCENARIOS.filter((scenario) => selected === null || selected.has(scenario.id));
    for (const scenario of listed) log(`[${String(scenario.id).padStart(2)}] ${scenario.name}`);
    log(`${listed.length}/${SCENARIOS.length} scenarios selected`);
    return 0;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const screenshotsDir = NodePath.resolve(
    values["screenshots-dir"] ?? NodePath.join(NodeOS.tmpdir(), `scuttle-e2e-artifacts-${stamp}`),
  );
  NodeFS.mkdirSync(screenshotsDir, { recursive: true });
  const web = parseWeb(values.web, values["desktop-bundle"]);
  let exitCode = 0;

  if (values.scenarios) {
    const retries = parseRetries(values.retries);
    const run = (only: ReadonlySet<number> | null) =>
      runScenarioSuite({ web, keepTemp: values["keep-temp"], only, screenshotsDir });
    const results = await withRetries(await run(selected), retries, run);
    summarize(results);
    const reportPath = NodePath.join(screenshotsDir, "scenarios-report.json");
    NodeFS.writeFileSync(reportPath, `${JSON.stringify(results, null, 2)}\n`);
    log(`report: ${reportPath}`);
    if (results.some((r) => r.status !== "pass")) exitCode = 1;
  }

  if (values.dogfood) {
    const rounds = values.rounds === undefined ? 1 : Number.parseInt(values.rounds, 10);
    if (!Number.isFinite(rounds) || rounds < 1)
      throw new Error(`Invalid --rounds: ${values.rounds}`);
    const timeoutMinutes =
      values["round-timeout"] === undefined ? 45 : Number(values["round-timeout"]);
    if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
      throw new Error(`Invalid --round-timeout: ${values["round-timeout"]}`);
    }
    const outcome = await runDogfood({
      projectPath: NodePath.resolve(values.project ?? NodePath.resolve(import.meta.dir, "../..")),
      rounds,
      model: values.model ?? "claude-opus-5-5",
      effort: values.effort ?? "high",
      extraTask: values.task ?? null,
      outDir: NodePath.join(screenshotsDir, "dogfood"),
      web,
      keepTemp: values["keep-temp"],
      allowPr: values["allow-pr"],
      roundTimeoutMs: timeoutMinutes * 60_000,
      runtime: parseRuntime(values.runtime),
      threadCode: values["thread-code"] ?? null,
      setupScript: values["setup-script"] ?? null,
      prompt:
        values["prompt-file"] === undefined
          ? null
          : NodeFS.readFileSync(NodePath.resolve(values["prompt-file"]), "utf8"),
      log,
    });
    if (!outcome.ok) exitCode = 1;
  }
  if (values.steer) {
    const outcome = await runSteerLive({
      model: values.model ?? "claude-opus-5-5",
      effort: values.effort ?? "high",
      outDir: NodePath.join(screenshotsDir, "steer"),
      web,
      keepTemp: values["keep-temp"],
      log,
    });
    if (!outcome.ok) exitCode = 1;
  }
  log(`artifacts: ${screenshotsDir}`);
  return exitCode;
};

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    process.exit(1);
  }
}
