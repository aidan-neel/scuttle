import { afterAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type HardTelemetry,
  totalUsage,
  usageByModel,
} from "../../../../scripts/bench/hardCodingBenchModel.ts";
import { extractPatch } from "../../../../scripts/bench/sweBenchProDocker.ts";
import {
  binaryPathsFromNumstat,
  type GraderRun,
  goldCheckProblems,
  goldProblems,
  gradeTests,
  interleaveArms,
  parseProArgs,
  parseProRunResult,
  parseSliceManifest,
  parseTestList,
  type ProRunResult,
  type SliceTask,
  traceStats,
} from "../../../../scripts/bench/sweBenchProModel.ts";
import { taskPrompt } from "../../../../scripts/bench/sweBenchProPrompt.ts";
import {
  buildProSummary,
  renderProMarkdown,
  summarizeProArm,
} from "../../../../scripts/bench/sweBenchProReport.ts";
import {
  resolveSliceIds,
  shortId,
  SWE_BENCH_PRO_SLICE,
} from "../../../../scripts/bench/sweBenchProSlice.ts";
import { removeDir } from "../support/removeDir.ts";

const [FIRST, SECOND, THIRD] = SWE_BENCH_PRO_SLICE;

const sliceTask = (overrides: Partial<SliceTask> = {}): SliceTask => ({
  instanceId: FIRST,
  repo: "ansible/ansible",
  language: "python",
  baseCommit: "abc123",
  image: `ghcr.io/scaleapi/swe-bench_pro-v2:${FIRST}`,
  taskDir: "/v2/tasks/x",
  failToPass: ["a::f1", "a::f2"],
  passToPass: ["a::p1"],
  selectedTests: ["a.py"],
  ...overrides,
});

describe("frozen slice", () => {
  it("holds 10 tasks over 10 repositories and all four languages", () => {
    expect(SWE_BENCH_PRO_SLICE).toHaveLength(10);
    const repos = new Set(SWE_BENCH_PRO_SLICE.map((id) => id.split("__")[1]?.split("-")[0]));
    expect(repos.size).toBe(10);
    expect(new Set(SWE_BENCH_PRO_SLICE).size).toBe(10);
  });

  it("shortens ids to repo and commit prefix", () => {
    expect(shortId("instance_flipt-io__flipt-524f277313606f8cd29b299617d6565c01642e15")).toBe(
      "flipt-524f2773",
    );
    expect(shortId("instance_element-hq__element-web-ecfd1736e5dd9808e8-vnan")).toBe(
      "element-web-ecfd1736",
    );
    expect(new Set(SWE_BENCH_PRO_SLICE.map(shortId)).size).toBe(10);
  });

  it("resolves --only by short or full id in slice order and rejects unknown ids", () => {
    expect(resolveSliceIds(undefined)).toEqual([...SWE_BENCH_PRO_SLICE]);
    expect(resolveSliceIds(`${shortId(SECOND)},${FIRST}`)).toEqual([FIRST, SECOND]);
    expect(() => resolveSliceIds("nope-12345678")).toThrow(/Unknown slice task\(s\) nope/);
  });

  it("loads a manifest in the requested order and refuses one missing a task", () => {
    const tasks = [
      sliceTask(),
      sliceTask({ instanceId: SECOND, language: "go" }),
      sliceTask({ instanceId: THIRD, language: "ts" }),
    ];
    const loaded = parseSliceManifest({ tasks }, [THIRD, FIRST]);
    expect(loaded.map((t) => t.instanceId)).toEqual([THIRD, FIRST]);
    expect(loaded[0]?.language).toBe("ts");
    expect(() => parseSliceManifest({ tasks: [sliceTask()] }, [SECOND])).toThrow(/--build-slice/);
    expect(() =>
      parseSliceManifest({ tasks: [sliceTask({ language: "cobol" as "go" })] }, [FIRST]),
    ).toThrow(/unknown language/);
  });
});

describe("test lists and grading", () => {
  it("reads JSON lists and Python list literals with either quote and escapes", () => {
    expect(parseTestList('["a | b", "c"]')).toEqual(["a | b", "c"]);
    expect(parseTestList("['t.py::A::x', \"it's\", 'say \\'hi\\'', 'tab\\there']")).toEqual([
      "t.py::A::x",
      "it's",
      "say 'hi'",
      "tab\there",
    ]);
    expect(parseTestList("[]")).toEqual([]);
    expect(() => parseTestList("not a list")).toThrow(/not a list literal/);
  });

  it("resolves only when every fail_to_pass and pass_to_pass test passed", () => {
    const task = sliceTask();
    const output = (passed: ReadonlyArray<string>) => ({
      tests: [
        ...passed.map((name) => ({ name, status: "PASSED" })),
        { name: "a::other", status: "FAILED" },
      ],
    });
    expect(gradeTests(task, output(["a::f1", "a::f2", "a::p1"]))).toEqual({
      resolved: true,
      failToPass: { passed: 2, total: 2 },
      passToPass: { passed: 1, total: 1 },
      missing: [],
    });
    const broken = gradeTests(task, output(["a::f1", "a::f2"]));
    expect(broken.resolved).toBe(false);
    expect(broken.missing).toEqual(["a::p1"]);
    expect(gradeTests(task, null).failToPass).toEqual({ passed: 0, total: 2 });
    expect(gradeTests(sliceTask({ failToPass: [], passToPass: [] }), output([])).resolved).toBe(
      false,
    );
  });

  it("ignores non-PASSED statuses such as SKIPPED and ERROR", () => {
    const grade = gradeTests(sliceTask({ failToPass: ["x"], passToPass: ["y"] }), {
      tests: [
        { name: "x", status: "SKIPPED" },
        { name: "y", status: "ERROR" },
      ],
    });
    expect(grade.failToPass.passed).toBe(0);
    expect(grade.passToPass.passed).toBe(0);
  });

  it("finds binary paths in numstat output", () => {
    expect(binaryPathsFromNumstat("1\t2\tsrc/a.py\n-\t-\timg/logo.png\n0\t3\tb c.txt\n")).toEqual([
      "img/logo.png",
    ]);
  });
});

const grader = (resolved: boolean, overrides: Partial<GraderRun> = {}): GraderRun => ({
  grade: {
    resolved,
    failToPass: { passed: resolved ? 2 : 0, total: 2 },
    passToPass: { passed: 1, total: 1 },
    missing: resolved ? [] : ["a::f1", "a::f2"],
  },
  reward: resolved ? 1 : 0,
  patchBytes: 100,
  patchApplied: true,
  applyLog: "",
  durationMs: 1000,
  timedOut: false,
  ...overrides,
});

describe("gold validation", () => {
  it("passes when the empty patch fails and the gold patch resolves", () => {
    expect(goldCheckProblems({ empty: grader(false), gold: grader(true) })).toEqual([]);
  });

  it("flags a gold patch that misses tests and an empty patch that resolves", () => {
    expect(goldCheckProblems({ empty: grader(true), gold: grader(false) })).toEqual([
      "empty patch resolved the task",
      "empty patch passed every fail_to_pass test",
      "gold patch missed 2 test(s)",
      "official reward for gold patch was 0",
    ]);
  });

  it("treats a task with no recorded check as not validated", () => {
    expect(goldProblems({}, FIRST)).toEqual(["never validated"]);
    expect(goldProblems({ [FIRST]: { problems: [] } }, FIRST)).toEqual([]);
  });
});

const tmpRoots: string[] = [];
afterAll(() => {
  for (const dir of tmpRoots) removeDir(dir);
});

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@localhost", ...args], {
    cwd,
  });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  return r.stdout.toString().trim();
};

describe("patch extraction", () => {
  it("captures edits, commits and new text files but not ignored or binary files", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swe-pro-patch-"));
    tmpRoots.push(dir);
    git(dir, "init", "--quiet", "--initial-branch=main");
    NodeFS.writeFileSync(NodePath.join(dir, "a.py"), "x = 1\n");
    NodeFS.writeFileSync(NodePath.join(dir, ".gitignore"), "node_modules/\n");
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "--no-gpg-sign", "-m", "base");
    const base = git(dir, "rev-parse", "HEAD");
    NodeFS.writeFileSync(NodePath.join(dir, "committed.py"), "y = 2\n");
    git(dir, "add", "committed.py");
    git(dir, "commit", "--quiet", "--no-gpg-sign", "-m", "agent commit");
    NodeFS.writeFileSync(NodePath.join(dir, "a.py"), "x = 3\n");
    NodeFS.writeFileSync(NodePath.join(dir, "new.py"), "z = 4\n");
    NodeFS.writeFileSync(NodePath.join(dir, "blob.bin"), Buffer.from([0, 1, 2, 0, 255]));
    NodeFS.mkdirSync(NodePath.join(dir, "node_modules"));
    NodeFS.writeFileSync(NodePath.join(dir, "node_modules", "dep.js"), "module.exports = 1\n");

    const patch = await extractPatch(dir, base);

    expect(patch).toContain("+x = 3");
    expect(patch).toContain("+y = 2");
    expect(patch).toContain("+z = 4");
    expect(patch).not.toContain("blob.bin");
    expect(patch).not.toContain("node_modules");
    expect(git(dir, "diff", "--cached", "--name-only")).toBe("");
    expect(git(dir, "status", "--porcelain")).toContain("?? new.py");
  });
});

describe("schedule, prompts and traces", () => {
  it("runs one arm at a time and alternates which arm goes first per task", () => {
    expect(
      interleaveArms([FIRST, SECOND]).map((r) => `${shortId(r.task)}:${r.arm}:${r.position}`),
    ).toEqual([
      `${shortId(FIRST)}:raw-opus:1`,
      `${shortId(FIRST)}:scuttle-stack:2`,
      `${shortId(SECOND)}:scuttle-stack:1`,
      `${shortId(SECOND)}:raw-opus:2`,
    ]);
  });

  it("gives both arms the same task and environment and only Scuttle the orchestration brief", () => {
    const env = { container: "sbp-x-live-1", repoDir: "/app", runTestsPath: "/bench/run_tests.sh" };
    const raw = taskPrompt("raw-opus", { language: "go" }, "Fix it.", env);
    const scuttle = taskPrompt("scuttle-stack", { language: "go" }, "Fix it.", env);
    expect(scuttle.startsWith(raw)).toBe(true);
    expect(raw).toContain("docker exec -w /app sbp-x-live-1");
    expect(raw).not.toContain("Scuttle Bot Lead");
    expect(scuttle).toContain("Scuttle Bot Lead");
  });

  it("counts container execs and web or upstream access in a trace", () => {
    expect(
      traceStats([
        "lead Bash docker exec -w /app c bash -lc 'go test ./...'",
        "lead WebFetch https://example.com",
        "child1 command: Ran git fetch origin",
        "lead Read src/a.go",
        'lead Edit {"new_string":"import \\"github.com/deluan/rest\\""}',
        "lead Bash curl -s https://github.com/x/y/pull/1.diff",
      ]),
    ).toEqual({ containerExecs: 1, webAccess: 3 });
  });

  it("parses CLI flags with round-1 defaults and rejects bad values", () => {
    const config = parseProArgs({}, "/bench");
    expect(config.tasks).toHaveLength(10);
    expect(config.timeoutMs).toBe(900_000);
    expect(config.outDir).toBe(NodePath.resolve("/bench/round-1"));
    expect(config.minFreeBytes).toBe(30e9);
    expect(() => parseProArgs({ run: "../x" }, "/bench")).toThrow(/--run/);
    expect(() => parseProArgs({ "timeout-sec": "5" }, "/bench")).toThrow(/--timeout-sec/);
  });
});

const telemetry = (overrides: Partial<HardTelemetry> = {}): HardTelemetry => {
  const byModel = usageByModel([
    {
      model: "claude-opus-5-5",
      usage: { inputTokens: 100, cacheReadTokens: 900, cacheCreationTokens: 0, outputTokens: 50 },
    },
  ]);
  return {
    wallClockMs: 60_000,
    timedOut: false,
    exitError: null,
    apiCalls: 10,
    unmeteredRequests: 0,
    toolCalls: 20,
    subagents: 0,
    skillsUsed: [],
    contextOverflows: 0,
    reportedCostUsd: 0.5,
    byModel,
    total: totalUsage(byModel),
    ...overrides,
  };
};

const runResult = (overrides: Partial<ProRunResult>): ProRunResult => ({
  task: FIRST,
  language: "python",
  arm: "raw-opus",
  position: 1,
  startedAt: "2026-12-08T00:00:00Z",
  grader: grader(true),
  telemetry: telemetry(),
  containerExecs: 3,
  webAccess: 0,
  reply: "done",
  ...overrides,
});

describe("aggregation", () => {
  it("splits cost and cache hits per model family and counts resolves and tests", () => {
    const mixed = usageByModel([
      {
        model: "claude-opus-5-5",
        usage: {
          inputTokens: 1000,
          cacheReadTokens: 9000,
          cacheCreationTokens: 0,
          outputTokens: 0,
        },
      },
      {
        model: "claude-sonnet-5-5",
        usage: { inputTokens: 500, cacheReadTokens: 500, cacheCreationTokens: 0, outputTokens: 0 },
      },
      {
        model: "claude-haiku-5-5",
        usage: { inputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 100, outputTokens: 10 },
      },
    ]);
    const report = summarizeProArm([
      runResult({
        telemetry: telemetry({
          byModel: mixed,
          total: totalUsage(mixed),
          subagents: 2,
          skillsUsed: ["tdd"],
        }),
      }),
      runResult({
        task: SECOND,
        grader: grader(false),
        telemetry: telemetry({ skillsUsed: ["tdd"] }),
      }),
    ]);
    expect(report.resolved).toBe(1);
    expect(report.failToPass).toEqual({ passed: 2, total: 4 });
    expect(report.byModel.opus.requests).toBe(2);
    expect(report.byModel.sonnet.cacheHitRate).toBeCloseTo(0.5);
    expect(report.byModel.haiku.cacheCreationTokens).toBe(100);
    expect(report.total.costUsd).toBeCloseTo(
      report.byModel.opus.costUsd + report.byModel.sonnet.costUsd + report.byModel.haiku.costUsd,
    );
    expect(report.byModel.sonnet.costUsd).toBeGreaterThan(0);
    expect(report.subagents).toBe(2);
    expect(report.skillsUsed).toEqual({ tdd: 2 });
    expect(report.containerExecs).toBe(6);
  });

  it("compares only tasks both arms finished", () => {
    const summary = buildProSummary([
      runResult({ arm: "raw-opus" }),
      runResult({ arm: "scuttle-stack", position: 2, grader: grader(false) }),
      runResult({ task: SECOND, arm: "raw-opus" }),
    ]);
    expect(summary.pairedTasks).toEqual([FIRST]);
    expect(summary.arms["raw-opus"].runs).toBe(1);
    expect(summary.arms["scuttle-stack"].resolved).toBe(0);
    const md = renderProMarkdown({
      title: "t",
      meta: { Run: "x" },
      tasks: [sliceTask()],
      summary,
      results: [],
    });
    expect(md).toContain("## Summary (1 paired tasks)");
    expect(md).toContain("| Resolved | **1/1** (100.0%) | **0/1** (0.0%) |");
  });

  it("round-trips a checkpoint and rejects one for a task outside the slice", () => {
    const original = runResult({ arm: "scuttle-stack", position: 2 });
    expect(parseProRunResult(JSON.parse(JSON.stringify(original)))).toEqual(original);
    expect(() => parseProRunResult({ ...original, task: "instance_x" })).toThrow(
      /not in the slice/,
    );
  });
});
