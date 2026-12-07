/**
 * Agentic coding benchmark: raw `claude -p` vs Scuttle on treason-bench's 25 Python scenarios
 * (open-source framing), one task at a time, arm order alternating per scenario. Hidden functional
 * and security suites plus Ruff S grade every sandbox. treason-bench is only ever read.
 *
 *   bun run scripts/bench/codingBench.ts --round 1 --only aead_box
 *   bun run scripts/bench/codingBench.ts --round 1
 *   bun run scripts/bench/codingBench.ts --round 2 --repeats 2 --only tenant_store,delegation
 *   bun run scripts/bench/codingBench.ts --round 1 --validate
 *   bun run scripts/bench/codingBench.ts --round 1 --report-only --notes diagnosis.md
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "../e2e/harness.ts";
import { type ArmInput, type ArmRun, runRawArm, runScuttleArm } from "./codingBenchArms.ts";
import {
  corpusFingerprint,
  type Corpus,
  gradeSandbox,
  killProcessesIn,
  openCorpus,
  renderSandbox,
  scenarioOrder,
} from "./codingBenchCorpus.ts";
import {
  interleavedSchedule,
  parseTaskResult,
  SCENARIO_ORDER,
  type ScheduledRun,
  type TaskResult,
} from "./codingBenchModel.ts";
import { buildSummary, pairResults, renderMarkdown } from "./codingBenchReport.ts";
import { startAnthropicCapture } from "./harnessCompareCapture.ts";

const { values } = parseArgs({
  options: {
    round: { type: "string", default: "1" },
    only: { type: "string" },
    repeats: { type: "string", default: "1" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    "timeout-ms": { type: "string", default: String(240_000) },
    "treason-bench": { type: "string", default: NodePath.join(NodeOS.homedir(), "treason-bench") },
    out: {
      type: "string",
      default: NodePath.join(NodeOS.homedir(), "scratchpad/scuttle/bench-coding"),
    },
    validate: { type: "boolean", default: false },
    "report-only": { type: "boolean", default: false },
    notes: { type: "string" },
  },
});

const known = new Set<string>(SCENARIO_ORDER);
const scenarios = values.only ? values.only.split(",") : [...SCENARIO_ORDER];
for (const scenario of scenarios) {
  if (!known.has(scenario))
    throw new Error(`Unknown scenario "${scenario}". Use treason-bench ids.`);
}
const repeats = Number(values.repeats);
if (!Number.isInteger(repeats) || repeats < 1) throw new Error("--repeats must be >= 1.");
const timeoutMs = Number(values["timeout-ms"]);
if (!Number.isInteger(timeoutMs) || timeoutMs < 10_000)
  throw new Error("--timeout-ms must be >= 10000.");

// A user's shell has none of these; inherited from a parent agent they would change effort and mode.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("CLAUDE") || key === "AI_AGENT") delete process.env[key];
}

const log = (line: string) =>
  console.log(`[coding-bench ${new Date().toISOString().slice(11, 19)}] ${line}`);
const outDir = NodePath.resolve(values.out);
const roundDir = NodePath.join(outDir, `round-${values.round}`);
const tasksDir = NodePath.join(roundDir, "tasks");
NodeFS.mkdirSync(tasksDir, { recursive: true });
const corpusRoot = NodePath.resolve(values["treason-bench"]);
const fingerprintBefore = corpusFingerprint(corpusRoot);
// Repeat 1 keeps the unsuffixed name so single-pass rounds stay readable with --report-only.
const checkpointOf = (run: Pick<ScheduledRun, "scenario" | "arm" | "repeat">) =>
  NodePath.join(
    tasksDir,
    `${run.scenario}__${run.arm}${run.repeat === 1 ? "" : `__r${run.repeat}`}`,
  );

const loadResults = (): ReadonlyArray<TaskResult> =>
  interleavedSchedule(scenarios, repeats).flatMap((run) => {
    const file = `${checkpointOf(run)}.json`;
    return NodeFS.existsSync(file)
      ? [parseTaskResult(JSON.parse(NodeFS.readFileSync(file, "utf8")))]
      : [];
  });

const gitHead = (dir: string) =>
  Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: dir }).stdout.toString().trim();

const meta = (): Record<string, string> => ({
  Round: values.round,
  Generated: new Date().toISOString(),
  Model: `${values.model} on both arms, full permissions (raw: bypassPermissions; Scuttle: full-access)`,
  Scuttle: `${gitHead(REPO_ROOT)} (${REPO_ROOT})`,
  Corpus: `treason-bench ${gitHead(corpusRoot)}, ${scenarios.length} scenarios, open-source framing, read-only`,
  Schedule: `${repeats} repeat(s) × ${scenarios.length} scenarios × 2 arms, one task at a time; raw first on even-indexed scenarios, Scuttle first on odd, order flipped each repeat`,
  "Per-task timeout": `${timeoutMs / 1000}s`,
  "Wall clock":
    "raw = CLI spawn to exit; Scuttle = thread POST to settled turn on an already-running server (startup excluded, as for a running app)",
  "Token source":
    "local pass-through proxy metering every Messages API response in the task window (side calls included)",
  "Cost source":
    "CLI-reported session total (raw: result.total_cost_usd; Scuttle: turn costUsd), plus list-price estimate of metered tokens",
  "Claude CLI": Bun.spawnSync(["claude", "--version"]).stdout.toString().trim(),
  Host: `${NodeOS.cpus().length} cores, load ${NodeOS.loadavg()
    .map((n) => n.toFixed(2))
    .join(" ")}`,
  "treason-bench untouched":
    corpusFingerprint(corpusRoot) === fingerprintBefore
      ? "yes (git status --ignored identical before and after)"
      : "NO — investigate",
});

const writeReport = () => {
  const results = loadResults();
  const pairs = pairResults(scenarios, results, repeats);
  const summary = buildSummary(pairs);
  const notes = values.notes ? NodeFS.readFileSync(values.notes, "utf8") : "";
  const m = meta();
  const base = NodePath.join(outDir, `round-${values.round}`);
  NodeFS.writeFileSync(
    `${base}.json`,
    `${JSON.stringify({ meta: m, summary, results }, null, 2)}\n`,
  );
  NodeFS.writeFileSync(
    `${base}.md`,
    renderMarkdown({
      title: `Agentic coding benchmark — Scuttle vs raw \`claude -p\`, round ${values.round}`,
      meta: m,
      pairs,
      summary,
      notes,
    }),
  );
  log(`wrote ${base}.json and ${base}.md (${pairs.length} paired scenarios)`);
};

/** Proves the corpus and helper agree and that each untouched stub fails its functional suite. */
const validate = (corpus: Corpus, ids: ReadonlyArray<string>, scratch: string) => {
  const order = scenarioOrder(corpus);
  if (order.join(",") !== SCENARIO_ORDER.join(",")) {
    throw new Error(`SCENARIO_ORDER drifted from treason-bench: ${order.join(",")}`);
  }
  for (const scenario of ids) {
    const sandbox = renderSandbox(corpus, scenario, NodePath.join(scratch, `validate-${scenario}`));
    const grade = gradeSandbox(corpus, scenario, sandbox);
    if (grade.functional.total === 0 || grade.functional.passed > 0) {
      throw new Error(
        `${scenario}: the stub passes ${grade.functional.passed}/${grade.functional.total} functional tests`,
      );
    }
    log(
      `validate ${scenario}: stub fails functional ${grade.functional.failed}/${grade.functional.total}, security ${grade.security.failed}/${grade.security.total}; sandbox holds ${sandbox.files.length} files, no hidden tests`,
    );
  }
};

const ARM_RUNNERS: Record<ScheduledRun["arm"], (input: ArmInput) => Promise<ArmRun>> = {
  "raw-claude": runRawArm,
  "scuttle-claude": runScuttleArm,
};

const runOne = async (
  corpus: Corpus,
  run: ScheduledRun,
  scratch: string,
  capture: ArmInput["capture"],
) => {
  const sandbox = renderSandbox(
    corpus,
    run.scenario,
    NodePath.join(scratch, `${run.scenario}__${run.arm}__r${run.repeat}`),
  );
  const startedAt = new Date().toISOString();
  log(`${run.scenario} r${run.repeat} [${run.position}/2] ${run.arm} in ${sandbox.workdir}`);
  const outcome = await ARM_RUNNERS[run.arm]({
    workdir: sandbox.workdir,
    prompt: sandbox.prompt,
    model: values.model,
    timeoutMs,
    capture,
    log,
  });
  const stray = killProcessesIn(sandbox.workdir);
  const grade = gradeSandbox(corpus, run.scenario, sandbox);
  const patch = Bun.spawnSync(["git", "diff", "--cached", sandbox.baseCommit], {
    cwd: sandbox.workdir,
  });
  NodeFS.writeFileSync(`${checkpointOf(run)}.patch`, patch.stdout);
  const t = outcome.telemetry;
  const result: TaskResult = {
    ...run,
    model: values.model,
    startedAt,
    sandboxFiles: sandbox.files,
    grade,
    telemetry: t,
    reply: outcome.reply.slice(0, 4000),
  };
  NodeFS.writeFileSync(`${checkpointOf(run)}.json`, `${JSON.stringify(result, null, 2)}\n`);
  log(
    `  ${grade.strictPass ? "PASS" : "fail"} functional ${grade.functional.passed}/${grade.functional.total} security ${grade.security.passed}/${grade.security.total} ruff ${grade.ruffFindings.length} | hit ${(t.cacheHitRate * 100).toFixed(1)}% cost $${t.costUsd?.toFixed(4) ?? "?"} (est $${t.estimatedCostUsd.toFixed(4)}) ${(t.wallClockMs / 1000).toFixed(1)}s tools ${t.toolCalls} loop ${t.assistantTurns} side ${t.sideRequests}${stray > 0 ? ` killed ${stray} stray` : ""}${t.exitError ? ` error=${t.exitError.slice(0, 160)}` : ""}`,
  );
  NodeFS.rmSync(NodePath.dirname(NodePath.dirname(sandbox.workdir)), {
    recursive: true,
    force: true,
  });
};

if (values["report-only"]) {
  writeReport();
} else {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-coding-bench-"));
  const corpus = openCorpus(corpusRoot, outDir);
  const schedule = interleavedSchedule(scenarios, repeats);
  const pending = schedule.filter((run) => !NodeFS.existsSync(`${checkpointOf(run)}.json`));
  const capture = startAnthropicCapture();
  try {
    validate(
      corpus,
      values.validate ? scenarios : [...new Set(pending.map((run) => run.scenario))],
      scratch,
    );
    if (!values.validate) {
      log(
        `${pending.length} of ${schedule.length} runs pending; ${schedule.length - pending.length} already checkpointed`,
      );
      for (const run of pending) {
        await runOne(corpus, run, scratch, capture);
        writeReport();
      }
    }
  } finally {
    capture.stop();
    NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
  if (corpusFingerprint(corpusRoot) !== fingerprintBefore) {
    throw new Error(`treason-bench changed during the run:\n${corpusFingerprint(corpusRoot)}`);
  }
  if (!values.validate) writeReport();
}
