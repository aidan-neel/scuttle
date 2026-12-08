/**
 * SWE-bench Pro HARD benchmark: raw `claude -p` on Opus 5.5 vs a Scuttle Bot Lead on Opus 5.5 with
 * Sonnet and Haiku subagents and Scuttle skills, on a frozen 10-task slice of real repositories.
 * Each agent edits a host checkout of the task image with a live, offline container for its
 * toolchain. Only its `git diff` is graded, by ScaleAI's unchanged verifier in a fresh container.
 *
 *   bun scripts/bench/sweBenchPro.ts --build-slice
 *   bun scripts/bench/sweBenchPro.ts --validate-gold
 *   bun scripts/bench/sweBenchPro.ts --only flipt-524f2773 --run smoke
 *   bun scripts/bench/sweBenchPro.ts --run round-1 [--report-only]
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "../e2e/harness.ts";
import { asRecord } from "../e2e/json.ts";
import { killProcessesIn } from "./codingBenchCorpus.ts";
import {
  type ArmInput,
  type ArmRun,
  cleanClaudeConfig,
  runRawOpus,
  runScuttleStack,
} from "./hardCodingBenchArms.ts";
import { type HardArm, LEAD_MODEL, SCUTTLE_MODEL_TIERS } from "./hardCodingBenchModel.ts";
import { startAnthropicCapture } from "./harnessCompareCapture.ts";
import {
  ensureImage,
  extractPatch,
  gradePatch,
  materializeWorkspace,
  reclaimTaskDisk,
  RUN_TESTS_PATH,
  run,
  startLiveContainer,
  stopLiveContainer,
} from "./sweBenchProDocker.ts";
import {
  buildSliceManifest,
  goldPatchOf,
  instructionOf,
  loadSlice,
} from "./sweBenchProManifest.ts";
import {
  type GoldCheck,
  goldCheckProblems,
  goldProblems,
  interleaveArms,
  parseProArgs,
  parseProRunResult,
  type ProRunResult,
  proRunKey,
  type ScheduledProRun,
  type SliceTask,
  traceStats,
} from "./sweBenchProModel.ts";
import { taskPrompt } from "./sweBenchProPrompt.ts";
import { buildProSummary, renderProMarkdown } from "./sweBenchProReport.ts";
import { shortId } from "./sweBenchProSlice.ts";

const { values } = parseArgs({
  options: {
    "build-slice": { type: "boolean", default: false },
    "validate-gold": { type: "boolean", default: false },
    only: { type: "string" },
    "timeout-sec": { type: "string" },
    "grade-timeout-sec": { type: "string" },
    "min-free-gb": { type: "string" },
    run: { type: "string" },
    root: { type: "string" },
    "report-only": { type: "boolean", default: false },
  },
});
const config = parseProArgs(
  values,
  NodePath.join(NodeOS.homedir(), "scratchpad/scuttle/bench-swebench-pro"),
);

// A user's shell has none of these; inherited from a parent agent they would change effort and mode.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("CLAUDE") || key === "AI_AGENT") delete process.env[key];
}

const log = (line: string) =>
  console.log(`[swe-pro ${new Date().toISOString().slice(11, 19)}] ${line}`);
const tasksDir = NodePath.join(config.outDir, "tasks");
const workRoot = NodePath.join(config.root, "work");
const goldFile = NodePath.join(config.root, "validate-gold.json");
const keyOf = (r: Pick<ScheduledProRun, "task" | "arm">) => proRunKey(r, shortId(r.task));
const checkpointOf = (r: Pick<ScheduledProRun, "task" | "arm">) =>
  NodePath.join(tasksDir, keyOf(r));

const readJson = (file: string): unknown => JSON.parse(NodeFS.readFileSync(file, "utf8"));

const loadResults = (): ReadonlyArray<ProRunResult> =>
  interleaveArms(config.tasks).flatMap((r) => {
    const file = `${checkpointOf(r)}.json`;
    return NodeFS.existsSync(file) ? [parseProRunResult(readJson(file))] : [];
  });

const gitHead = () =>
  Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT })
    .stdout.toString()
    .trim();

const meta = (): Record<string, string> => ({
  Run: config.run,
  Generated: new Date().toISOString(),
  Dataset:
    "ScaleAI/SWE-bench_Pro, config hard (HARD-51), split test; frozen 10-task slice in scripts/bench/sweBenchProSlice.ts",
  "raw-opus": `claude -p --model ${LEAD_MODEL} --permission-mode bypassPermissions --strict-mcp-config, clean CLAUDE_CONFIG_DIR (login only), ENABLE_CLAUDEAI_MCP_SERVERS=false`,
  "scuttle-stack": `Scuttle Bot Lead on ${LEAD_MODEL}; tiers ${Object.entries(SCUTTLE_MODEL_TIERS)
    .map(([tier, s]) => `${tier}=${s.model}`)
    .join(
      ", ",
    )}; Scuttle skills on; full-access; same clean config dir; orchestration brief appended`,
  Scuttle: `${gitHead()} (${REPO_ROOT})`,
  Environment:
    "host checkout of the image's /app plus a live --network none container of the task image, same for both arms",
  Grading:
    "agent git diff only, applied to a fresh container of the official image; ScaleAI v2 tests/test.sh unchanged (resets test files, applies hidden test_patch, runs run_script.sh + parser.py); resolved = every fail_to_pass and pass_to_pass test passed",
  Schedule: "one run at a time; arm order alternates per task",
  "Per-run timeout": `${config.timeoutMs / 1000}s agent, ${config.gradeTimeoutMs / 1000}s verifier`,
  "Token and cost source":
    "local pass-through proxy metering every Messages API response in the run window, priced at list rates",
  "Claude CLI": Bun.spawnSync(["claude", "--version"]).stdout.toString().trim(),
  Host: `${NodeOS.cpus().length} cores, load ${NodeOS.loadavg()
    .map((n) => n.toFixed(2))
    .join(" ")}`,
});

const writeReport = (tasks: ReadonlyArray<SliceTask>) => {
  const results = loadResults();
  const summary = buildProSummary(results);
  const m = meta();
  NodeFS.writeFileSync(
    NodePath.join(config.outDir, "summary.json"),
    `${JSON.stringify({ meta: m, summary, results }, null, 2)}\n`,
  );
  NodeFS.writeFileSync(
    NodePath.join(config.outDir, "summary.md"),
    renderProMarkdown({
      title: "SWE-bench Pro HARD: Scuttle stack vs raw Opus",
      meta: m,
      tasks,
      summary,
      results,
    }),
  );
  log(`wrote summary.md and summary.json (${summary.pairedTasks.length} paired tasks)`);
};

/** Removes a run directory even when a container left root-owned files in it. */
const removeDir = async (dir: string, image: string) => {
  try {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  } catch {
    await run(["docker", "run", "--rm", "-v", `${dir}:/w`, image, "rm", "-rf", "/w"]);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

const loadGold = (): Record<string, unknown> =>
  NodeFS.existsSync(goldFile) ? { ...asRecord(readJson(goldFile), "validate-gold.json") } : {};

const validateGold = async (tasks: ReadonlyArray<SliceTask>) => {
  const record = loadGold();
  let failures = 0;
  for (const task of tasks) {
    const short = shortId(task.instanceId);
    await ensureImage(task.image, log);
    const dir = NodePath.join(config.root, "validate-gold", short);
    const grade = (patch: string, kind: string) =>
      gradePatch({
        task,
        patch,
        name: `sbp-${short}-gold-${kind}`,
        logDir: NodePath.join(dir, kind),
        timeoutMs: config.gradeTimeoutMs,
      });
    const empty = await grade("", "empty");
    const gold = await grade(goldPatchOf(task), "gold");
    const problems = goldCheckProblems({ empty, gold });
    const check: GoldCheck & { readonly problems: ReadonlyArray<string> } = {
      empty,
      gold,
      problems,
    };
    record[task.instanceId] = check;
    failures += problems.length > 0 ? 1 : 0;
    const f = (g: typeof empty) =>
      `f2p ${g.grade.failToPass.passed}/${g.grade.failToPass.total} p2p ${g.grade.passToPass.passed}/${g.grade.passToPass.total} reward ${g.reward} ${(g.durationMs / 1000).toFixed(0)}s`;
    log(
      `${problems.length === 0 ? "OK  " : "FAIL"} ${short} (${task.language}): empty [${f(empty)}] gold [${f(gold)}]${problems.length > 0 ? ` -> ${problems.join("; ")}` : ""}`,
    );
    NodeFS.writeFileSync(goldFile, `${JSON.stringify(record, null, 2)}\n`);
  }
  return failures;
};

const ARM_RUNNERS: Record<HardArm, (input: ArmInput) => Promise<ArmRun>> = {
  "raw-opus": runRawOpus,
  "scuttle-stack": runScuttleStack,
};

const runOne = async (r: ScheduledProRun, task: SliceTask, capture: ArmInput["capture"]) => {
  const short = shortId(task.instanceId);
  const key = keyOf(r);
  const runDir = NodePath.join(workRoot, key);
  const workspace = NodePath.join(runDir, "repo");
  await removeDir(runDir, task.image);
  const repoDir = await materializeWorkspace(task, workspace);
  const container = `sbp-${short}-live-${r.position}`;
  await startLiveContainer({ task, name: container, workspace, repoDir });
  const prompt = taskPrompt(r.arm, task, instructionOf(task), {
    container,
    repoDir,
    runTestsPath: RUN_TESTS_PATH,
  });
  const startedAt = new Date().toISOString();
  log(`${short} [${r.position}/2] ${r.arm} in ${workspace}`);
  let outcome: ArmRun;
  try {
    outcome = await ARM_RUNNERS[r.arm]({
      workdir: workspace,
      claudeConfigDir: cleanClaudeConfig(runDir),
      prompt,
      timeoutMs: config.timeoutMs,
      capture,
      log,
    });
  } finally {
    killProcessesIn(workspace);
    await stopLiveContainer(container, repoDir);
  }
  const patch = await extractPatch(workspace, task.baseCommit);
  const grader = await gradePatch({
    task,
    patch,
    name: `sbp-${short}-grade-${r.position}`,
    logDir: `${checkpointOf(r)}.grade`,
    timeoutMs: config.gradeTimeoutMs,
  });
  NodeFS.writeFileSync(`${checkpointOf(r)}.patch`, patch);
  NodeFS.writeFileSync(`${checkpointOf(r)}.trace.txt`, `${outcome.trace.join("\n")}\n`);
  NodeFS.writeFileSync(`${checkpointOf(r)}.prompt.md`, prompt);
  const t = outcome.telemetry;
  const result: ProRunResult = {
    task: task.instanceId,
    language: task.language,
    arm: r.arm,
    position: r.position,
    startedAt,
    grader,
    telemetry: t,
    ...traceStats(outcome.trace),
    reply: outcome.reply.slice(0, 4000),
  };
  NodeFS.writeFileSync(`${checkpointOf(r)}.json`, `${JSON.stringify(result, null, 2)}\n`);
  const g = grader.grade;
  log(
    `  ${g.resolved ? "RESOLVED" : "unresolved"} f2p ${g.failToPass.passed}/${g.failToPass.total} p2p ${g.passToPass.passed}/${g.passToPass.total} patch ${grader.patchBytes}B${grader.patchApplied ? "" : " (did not apply)"} | $${t.total.costUsd.toFixed(2)} hit ${(t.total.cacheHitRate * 100).toFixed(1)}% ${(t.wallClockMs / 1000).toFixed(0)}s subagents ${t.subagents} skills ${t.skillsUsed.length} execs ${result.containerExecs}${t.exitError ? ` error=${t.exitError.slice(0, 160)}` : ""}`,
  );
  await removeDir(runDir, task.image);
};

const runLive = async (tasks: ReadonlyArray<SliceTask>) => {
  const gold = loadGold();
  const unvalidated = tasks.filter((t) => goldProblems(gold, t.instanceId).length > 0);
  if (unvalidated.length > 0)
    throw new Error(
      `Gold validation has not passed for ${unvalidated.map((t) => shortId(t.instanceId)).join(", ")}; run --validate-gold first.`,
    );
  const schedule = interleaveArms(config.tasks);
  const pending = schedule.filter((r) => !NodeFS.existsSync(`${checkpointOf(r)}.json`));
  log(`${pending.length} of ${schedule.length} runs pending`);
  const capture = startAnthropicCapture();
  try {
    for (const task of tasks) {
      const runs = pending.filter((r) => r.task === task.instanceId);
      if (runs.length === 0) continue;
      await ensureImage(task.image, log);
      for (const r of runs) {
        await runOne(r, task, capture);
        writeReport(tasks);
      }
      await reclaimTaskDisk(task, `sbp-${shortId(task.instanceId)}-`, config.minFreeBytes, log);
    }
  } finally {
    capture.stop();
  }
  writeReport(tasks);
};

NodeFS.mkdirSync(tasksDir, { recursive: true });
if (config.buildSlice) await buildSliceManifest(config.root, log);
const tasks = loadSlice(config.root, config.tasks);
if (config.reportOnly) {
  writeReport(tasks);
} else if (config.validateGold) {
  const failures = await validateGold(tasks);
  log(failures === 0 ? "gold validation passed" : `gold validation failed for ${failures} task(s)`);
  process.exitCode = failures === 0 ? 0 : 1;
} else if (!config.buildSlice) {
  await runLive(tasks);
}
