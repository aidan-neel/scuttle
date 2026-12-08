/**
 * Hard multi-file agentic coding benchmark: raw `claude -p` on Opus 5.5 vs a Scuttle Bot Lead on
 * Opus 5.5 with Sonnet and Haiku subagents and astack skills. Six TypeScript tasks under
 * `hardCorpus/`, one run at a time, arm order alternating per task. Hidden tests never enter the
 * agent's sandbox; they grade only the candidate's `src/` in a fresh scaffold.
 *
 *   bun scripts/bench/hardCodingBench.ts --validate
 *   bun scripts/bench/hardCodingBench.ts --only ledger-outbox --repeats 1
 *   bun scripts/bench/hardCodingBench.ts --run 2026-12-08 --report-only
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "../e2e/harness.ts";
import { killProcessesIn } from "./codingBenchCorpus.ts";
import {
  type ArmInput,
  type ArmRun,
  cleanClaudeConfig,
  runRawOpus,
  runScuttleStack,
} from "./hardCodingBenchArms.ts";
import { GRADING_TZ, gradeSource, renderSandbox, validateTask } from "./hardCodingBenchCorpus.ts";
import { parseBenchArgs } from "./hardCodingBenchConfig.ts";
import {
  type HardArm,
  type HardTask,
  type HardTaskResult,
  interleavedSchedule,
  LEAD_MODEL,
  parseHardTaskResult,
  runKey,
  type ScheduledRun,
  SCUTTLE_MODEL_TIERS,
} from "./hardCodingBenchModel.ts";
import { buildHardSummary, renderHardMarkdown } from "./hardCodingBenchReport.ts";
import { startAnthropicCapture } from "./harnessCompareCapture.ts";

const { values } = parseArgs({
  options: {
    validate: { type: "boolean", default: false },
    only: { type: "string" },
    repeats: { type: "string", default: "1" },
    "timeout-sec": { type: "string", default: "600" },
    "grade-timeout-sec": { type: "string", default: "120" },
    run: { type: "string" },
    out: { type: "string" },
    "report-only": { type: "boolean", default: false },
  },
});
const config = parseBenchArgs(values, {
  now: new Date(),
  defaultRoot: NodePath.join(NodeOS.homedir(), "scratchpad/scuttle/bench-hard"),
});

// A user's shell has none of these; inherited from a parent agent they would change effort and mode.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("CLAUDE") || key === "AI_AGENT") delete process.env[key];
}

const log = (line: string) =>
  console.log(`[hard-bench ${new Date().toISOString().slice(11, 19)}] ${line}`);
const tasksDir = NodePath.join(config.outDir, "tasks");
const checkpointOf = (run: Pick<ScheduledRun, "task" | "arm" | "repeat">) =>
  NodePath.join(tasksDir, runKey(run));

const loadResults = (): ReadonlyArray<HardTaskResult> =>
  interleavedSchedule(config.tasks, config.repeats).flatMap((run) => {
    const file = `${checkpointOf(run)}.json`;
    return NodeFS.existsSync(file)
      ? [parseHardTaskResult(JSON.parse(NodeFS.readFileSync(file, "utf8")))]
      : [];
  });

const gitHead = () =>
  Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT })
    .stdout.toString()
    .trim();

const meta = (): Record<string, string> => ({
  Run: config.run,
  Generated: new Date().toISOString(),
  "raw-opus": `claude -p --model ${LEAD_MODEL} --permission-mode bypassPermissions --strict-mcp-config, fresh session and clean config dir (login only) per task`,
  "scuttle-stack": `Bot Lead on ${LEAD_MODEL}; tiers ${Object.entries(SCUTTLE_MODEL_TIERS)
    .map(([tier, s]) => `${tier}=${s.model}`)
    .join(", ")}; Scuttle skills on; full-access; clean Claude config dir (login only) per task`,
  Scuttle: `${gitHead()} (${REPO_ROOT})`,
  Schedule: `one run at a time; arms alternate first position per task and flip per repeat; ${config.repeats} repeat(s)`,
  "Per-task timeout": `${config.timeoutMs / 1000}s`,
  Grading: `candidate src/ only, copied into a fresh scaffold with the hidden tests; one bun test process per hidden file (${config.gradeTimeoutMs / 1000}s each), TZ=${GRADING_TZ}`,
  "Token and cost source":
    "local pass-through proxy metering every Messages API response in the task window, priced at list rates",
  "Claude CLI": Bun.spawnSync(["claude", "--version"]).stdout.toString().trim(),
  Host: `${NodeOS.cpus().length} cores, load ${NodeOS.loadavg()
    .map((n) => n.toFixed(2))
    .join(" ")}`,
});

const writeReport = () => {
  const results = loadResults();
  const summary = buildHardSummary(results);
  const m = meta();
  NodeFS.writeFileSync(
    NodePath.join(config.outDir, "summary.json"),
    `${JSON.stringify({ meta: m, summary, results }, null, 2)}\n`,
  );
  NodeFS.writeFileSync(
    NodePath.join(config.outDir, "summary.md"),
    renderHardMarkdown({
      title: "Hard agentic coding benchmark: Scuttle stack vs raw Opus",
      meta: m,
      tasks: config.tasks,
      summary,
      results,
    }),
  );
  log(`wrote summary.md and summary.json in ${config.outDir} (${summary.pairedRuns} paired runs)`);
};

const ARM_RUNNERS: Record<HardArm, (input: ArmInput) => Promise<ArmRun>> = {
  "raw-opus": runRawOpus,
  "scuttle-stack": runScuttleStack,
};

const runOne = async (
  run: ScheduledRun,
  scratch: string,
  expected: Readonly<Record<string, number>>,
  capture: ArmInput["capture"],
) => {
  const sandbox = renderSandbox(run.task, NodePath.join(scratch, runKey(run)));
  const startedAt = new Date().toISOString();
  log(`${run.task} r${run.repeat} [${run.position}/2] ${run.arm} in ${sandbox.workdir}`);
  const outcome = await ARM_RUNNERS[run.arm]({
    workdir: sandbox.workdir,
    claudeConfigDir: cleanClaudeConfig(NodePath.join(scratch, runKey(run))),
    prompt: sandbox.prompt,
    timeoutMs: config.timeoutMs,
    capture,
    log,
  });
  const stray = killProcessesIn(sandbox.workdir);
  const grade = await gradeSource({
    task: run.task,
    srcDir: NodePath.join(sandbox.workdir, "src"),
    scratch,
    expected,
    fileTimeoutMs: config.gradeTimeoutMs,
  });
  Bun.spawnSync(["git", "add", "-A"], { cwd: sandbox.workdir });
  const patch = Bun.spawnSync(["git", "diff", "--cached", sandbox.baseCommit], {
    cwd: sandbox.workdir,
  });
  NodeFS.writeFileSync(`${checkpointOf(run)}.patch`, patch.stdout);
  NodeFS.writeFileSync(`${checkpointOf(run)}.trace.txt`, `${outcome.trace.join("\n")}\n`);
  const t = outcome.telemetry;
  const result: HardTaskResult = {
    ...run,
    leadModel: LEAD_MODEL,
    startedAt,
    sandboxFiles: sandbox.files,
    grade,
    telemetry: t,
    reply: outcome.reply.slice(0, 4000),
  };
  NodeFS.writeFileSync(`${checkpointOf(run)}.json`, `${JSON.stringify(result, null, 2)}\n`);
  log(
    `  ${grade.strictPass ? "PASS" : "fail"} ${grade.passed}/${grade.total} | hit ${(t.total.cacheHitRate * 100).toFixed(1)}% $${t.total.costUsd.toFixed(4)} ${(t.wallClockMs / 1000).toFixed(1)}s api ${t.apiCalls} tools ${t.toolCalls} subagents ${t.subagents} skills ${t.skillsUsed.length}${stray > 0 ? ` killed ${stray} stray` : ""}${t.exitError ? ` error=${t.exitError.slice(0, 160)}` : ""}`,
  );
  NodeFS.rmSync(NodePath.join(scratch, runKey(run)), { recursive: true, force: true });
};

const validateAll = async (tasks: ReadonlyArray<HardTask>, scratch: string) => {
  const expected: Partial<Record<HardTask, Readonly<Record<string, number>>>> = {};
  for (const task of tasks) {
    const v = await validateTask(task, scratch, config.gradeTimeoutMs);
    expected[task] = v.expected;
    const files = v.starter.files
      .map((f) => `${f.file} ${f.passed}/${f.expected}${f.timedOut ? " (timeout)" : ""}`)
      .join(", ");
    log(
      `validate ${task}: reference ${v.reference.passed}/${v.reference.total}; starter ${v.starter.passed}/${v.starter.total} [${files}]; sandbox holds no hidden tests`,
    );
  }
  return expected;
};

NodeFS.mkdirSync(tasksDir, { recursive: true });
if (config.reportOnly) {
  writeReport();
} else {
  const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-hard-bench-"));
  try {
    const schedule = interleavedSchedule(config.tasks, config.repeats);
    const pending = schedule.filter((run) => !NodeFS.existsSync(`${checkpointOf(run)}.json`));
    const toValidate = config.validate
      ? config.tasks
      : [...new Set(pending.map((run) => run.task))];
    const expected = await validateAll(toValidate, scratch);
    if (!config.validate) {
      log(
        `${pending.length} of ${schedule.length} runs pending; ${schedule.length - pending.length} already checkpointed`,
      );
      const capture = startAnthropicCapture();
      try {
        for (const run of pending) {
          await runOne(run, scratch, expected[run.task] ?? {}, capture);
          writeReport();
        }
      } finally {
        capture.stop();
      }
      writeReport();
    }
  } finally {
    NodeFS.rmSync(scratch, { recursive: true, force: true });
  }
}
