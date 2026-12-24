import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { cleanClaudeConfig } from "../../../../scripts/bench/hardCodingBenchArms.ts";
import { parseBenchArgs } from "../../../../scripts/bench/hardCodingBenchConfig.ts";
import {
  fileGrade,
  HARD_TASKS,
  type HardTaskResult,
  type HardTelemetry,
  hiddenGrade,
  interleavedSchedule,
  isClaudeOnlyStack,
  isSubagentActivity,
  modelFamily,
  parseHardTaskResult,
  parseJunit,
  runKey,
  SCUTTLE_MODEL_STACK,
  SCUTTLE_MODEL_TIERS,
  skillFromActivity,
  skillFromToolUse,
  totalUsage,
  usageByModel,
} from "../../../../scripts/bench/hardCodingBenchModel.ts";
import {
  buildHardSummary,
  renderHardMarkdown,
} from "../../../../scripts/bench/hardCodingBenchReport.ts";
import { removeDir } from "../support/removeDir.ts";
import { CAN_LINK_FILES } from "../support/platform.ts";

const NOW = new Date("2026-12-08T09:30:15Z");
const ROOT = "/bench-root";

describe("runner config", () => {
  it("defaults to all six tasks, one repeat and a 600s timeout under a timestamped run", () => {
    const config = parseBenchArgs({}, { now: NOW, defaultRoot: ROOT });
    expect(config.tasks).toEqual([...HARD_TASKS]);
    expect(config.tasks).toHaveLength(6);
    expect(config.repeats).toBe(1);
    expect(config.timeoutMs).toBe(600_000);
    expect(config.run).toBe("2026-12-08T09-30-15");
    expect(config.outDir).toBe(NodePath.resolve("/bench-root/2026-12-08T09-30-15"));
    expect(config.validate).toBe(false);
  });

  it("keeps --only tasks in corpus order and honours --repeats and --timeout-sec", () => {
    const config = parseBenchArgs(
      { only: "mini-sql-planner,ledger-outbox", repeats: "3", "timeout-sec": "900", run: "r2" },
      { now: NOW, defaultRoot: ROOT },
    );
    expect(config.tasks).toEqual(["ledger-outbox", "mini-sql-planner"]);
    expect(config.repeats).toBe(3);
    expect(config.timeoutMs).toBe(900_000);
    expect(config.outDir).toBe(NodePath.resolve("/bench-root/r2"));
  });

  it("rejects unknown tasks, bad numbers and unsafe run names", () => {
    const env = { now: NOW, defaultRoot: ROOT };
    expect(() => parseBenchArgs({ only: "ledger-outbox,nope" }, env)).toThrow(
      /Unknown task\(s\) nope/,
    );
    expect(() => parseBenchArgs({ repeats: "0" }, env)).toThrow(/--repeats/);
    expect(() => parseBenchArgs({ "timeout-sec": "1.5" }, env)).toThrow(/--timeout-sec/);
    expect(() => parseBenchArgs({ run: "../escape" }, env)).toThrow(/--run/);
    expect(() => parseBenchArgs({ run: ".." }, env)).toThrow(/--run/);
  });

  it("alternates which arm goes first per task and flips the pattern each repeat", () => {
    const schedule = interleavedSchedule(["ledger-outbox", "reactive-build-dag"], 2);
    expect(schedule.map((run) => `${run.task}:${run.arm}:${run.position}:${run.repeat}`)).toEqual([
      "ledger-outbox:raw-opus:1:0",
      "ledger-outbox:scuttle-stack:2:0",
      "reactive-build-dag:scuttle-stack:1:0",
      "reactive-build-dag:raw-opus:2:0",
      "ledger-outbox:scuttle-stack:1:1",
      "ledger-outbox:raw-opus:2:1",
      "reactive-build-dag:raw-opus:1:1",
      "reactive-build-dag:scuttle-stack:2:1",
    ]);
    expect(runKey(schedule[0]!)).toBe("ledger-outbox__raw-opus__r0");
  });
});

describe("Claude-only model stack", () => {
  it("maps large, xlarge, max and design to Opus, small and medium to Sonnet, nano to Haiku", () => {
    const models = Object.fromEntries(
      Object.entries(SCUTTLE_MODEL_TIERS).map(([tier, s]) => [tier, s.model]),
    );
    expect(models).toEqual({
      nano: "claude-haiku-5-5",
      small: "claude-sonnet-5-5",
      medium: "claude-sonnet-5-5",
      large: "claude-opus-5-5",
      xlarge: "claude-opus-5-5",
      max: "claude-opus-5-5",
      design: "claude-opus-5-5",
    });
    expect(SCUTTLE_MODEL_STACK.agent.model).toBe("claude-opus-5-5");
  });

  it("accepts only Claude selections capped at Opus 5.5", () => {
    expect(isClaudeOnlyStack(SCUTTLE_MODEL_TIERS)).toBe(true);
    expect(isClaudeOnlyStack(SCUTTLE_MODEL_STACK)).toBe(true);
    const fable = {
      ...SCUTTLE_MODEL_TIERS,
      max: { providerId: "claude", providerKind: "claude", model: "claude-fable-5-2" },
    };
    expect(isClaudeOnlyStack(fable)).toBe(false);
    const gemini = {
      ...SCUTTLE_MODEL_TIERS,
      small: { providerId: "antigravity", providerKind: "antigravity", model: "claude-sonnet-5-5" },
    };
    expect(isClaudeOnlyStack(gemini)).toBe(false);
  });
});

const JUNIT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="4" failures="1" skipped="1">
  <testsuite name="tests/a.test.ts" tests="4">
    <testcase name="passes &quot;quoted&quot; &amp; escaped" classname="a" time="0.01" assertions="2" />
    <testcase name="fails" classname="a" time="0.01">
      <failure type="AssertionError" message="nope">AssertionError: nope</failure>
    </testcase>
    <testcase name="is skipped" classname="a"><skipped /></testcase>
    <testcase name="also passes" classname="a" time="0"></testcase>
  </testsuite>
</testsuites>`;

describe("grading parser", () => {
  it("reads every junit test case with its status and decoded name", () => {
    expect(parseJunit(JUNIT)).toEqual([
      { name: 'passes "quoted" & escaped', status: "passed" },
      { name: "fails", status: "failed" },
      { name: "is skipped", status: "skipped" },
      { name: "also passes", status: "passed" },
    ]);
  });

  it("charges a hung or crashed file every test the reference ran in it", () => {
    const hung = fileGrade("scale.test.ts", 3, null, { timedOut: true, error: null });
    expect(hung).toEqual({
      file: "scale.test.ts",
      expected: 3,
      passed: 0,
      timedOut: true,
      error: "timed out",
    });
    const crashed = fileGrade("a.test.ts", 5, null, { timedOut: false, error: "SyntaxError" });
    expect(crashed.error).toBe("SyntaxError");
    const partial = fileGrade("a.test.ts", 5, parseJunit(JUNIT), { timedOut: false, error: null });
    expect(partial.passed).toBe(2);
  });

  it("never counts more passes than the reference expects and needs every test for a strict pass", () => {
    const extra = fileGrade("a.test.ts", 1, parseJunit(JUNIT), { timedOut: false, error: null });
    expect(extra.passed).toBe(1);
    expect(hiddenGrade([extra])).toMatchObject({ passed: 1, total: 1, strictPass: true });
    const grade = hiddenGrade([
      extra,
      fileGrade("b.test.ts", 2, null, { timedOut: true, error: null }),
    ]);
    expect(grade).toMatchObject({ passed: 1, total: 3, strictPass: false });
    expect(hiddenGrade([]).strictPass).toBe(false);
  });
});

describe("telemetry", () => {
  it("prices and caches tokens per model family", () => {
    const usage = (input: number, read: number, write: number, output: number) => ({
      inputTokens: input,
      cacheReadTokens: read,
      cacheCreationTokens: write,
      outputTokens: output,
    });
    const byModel = usageByModel([
      { model: "claude-opus-5-5", usage: usage(1_000_000, 3_000_000, 0, 0) },
      { model: "claude-sonnet-5-5", usage: usage(0, 0, 1_000_000, 1_000_000) },
      { model: "claude-haiku-5-5", usage: usage(1_000_000, 0, 0, 0) },
      { model: "claude-haiku-5-5", usage: null },
    ]);
    expect(byModel.opus).toMatchObject({ requests: 1, cacheHitRate: 0.75, costUsd: 6.5 });
    expect(byModel.sonnet).toMatchObject({ requests: 1, cacheHitRate: 0, costUsd: 18.75 });
    expect(byModel.haiku).toMatchObject({ requests: 1, costUsd: 1 });
    expect(totalUsage(byModel)).toMatchObject({ requests: 3, costUsd: 26.25 });
    expect(modelFamily("claude-fable-5-2")).toBe("other");
  });

  it("finds skills from Claude tool calls and Scuttle activity labels", () => {
    expect(skillFromToolUse("Skill", { skill: "tdd" })).toBe("tdd");
    expect(skillFromToolUse("Read", { file_path: "/x/vendor/astack/skills/deslop/SKILL.md" })).toBe(
      "deslop",
    );
    expect(skillFromToolUse("Read", { file_path: "/x/src/index.ts" })).toBeNull();
    expect(skillFromActivity("Ran Skill", "go")).toBe("go");
    expect(skillFromActivity("Read codehygiene/SKILL.md", undefined)).toBe("codehygiene");
    expect(skillFromActivity("Read src/index.ts", undefined)).toBeNull();
  });

  it("finds skills a lead reads through the shell, as Scuttle's SCUTTLE_SKILLS_DIR suggests", () => {
    expect(
      skillFromToolUse("Bash", { command: "cat $SCUTTLE_SKILLS_DIR/skills/tdd/SKILL.md" }),
    ).toBe("tdd");
    expect(
      skillFromToolUse("Bash", { command: "ls $SCUTTLE_SKILLS_DIR/skills/*/SKILL.md" }),
    ).toBeNull();
    expect(
      skillFromActivity("Ran a script", "sed -n 1,80p /opt/astack/skills/deslop/SKILL.md"),
    ).toBe("deslop");
    expect(skillFromActivity("Ran a script", "bun test")).toBeNull();
  });

  it("counts native Agent and Task calls in Scuttle activities as subagents", () => {
    expect(isSubagentActivity("Ran Agent")).toBe(true);
    expect(isSubagentActivity("Ran Task")).toBe(true);
    expect(isSubagentActivity("Ran delegate task")).toBe(false);
    expect(isSubagentActivity("Ran a script")).toBe(false);
  });
});

describe("clean Claude config", () => {
  it.skipIf(!CAN_LINK_FILES)(
    "holds only a symlink to the host login, so no personal CLAUDE.md or skills load",
    () => {
      const realHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bench-home-"));
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bench-run-"));
      try {
        NodeFS.mkdirSync(NodePath.join(realHome, ".claude", "skills", "tdd"), { recursive: true });
        NodeFS.writeFileSync(NodePath.join(realHome, ".claude", "CLAUDE.md"), "personal");
        NodeFS.writeFileSync(NodePath.join(realHome, ".claude", ".credentials.json"), "{}");
        const dir = cleanClaudeConfig(root, realHome);
        expect(NodeFS.readdirSync(dir)).toEqual([".credentials.json"]);
        expect(NodeFS.readlinkSync(NodePath.join(dir, ".credentials.json"))).toBe(
          NodePath.join(realHome, ".claude", ".credentials.json"),
        );
      } finally {
        removeDir(realHome);
        removeDir(root);
      }
    },
  );

  it("fails with a login hint when the host has no Claude credentials", () => {
    const realHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bench-home-"));
    try {
      expect(() => cleanClaudeConfig(realHome, realHome)).toThrow(/claude \/login/);
    } finally {
      removeDir(realHome);
    }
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

const result = (overrides: Partial<HardTaskResult>): HardTaskResult => ({
  task: "ledger-outbox",
  arm: "raw-opus",
  repeat: 0,
  position: 1,
  leadModel: "claude-opus-5-5",
  startedAt: "2026-12-08T00:00:00Z",
  sandboxFiles: ["src/index.ts"],
  grade: hiddenGrade([fileGrade("a.test.ts", 10, null, { timedOut: false, error: "boom" })]),
  telemetry: telemetry(),
  reply: "done",
  ...overrides,
});

describe("report aggregation", () => {
  const passing = hiddenGrade([
    { file: "a.test.ts", expected: 10, passed: 10, timedOut: false, error: null },
  ]);
  const results = [
    result({}),
    result({
      arm: "scuttle-stack",
      position: 2,
      grade: passing,
      telemetry: telemetry({
        subagents: 2,
        skillsUsed: ["tdd", "tdd", "go"],
        wallClockMs: 120_000,
      }),
    }),
    result({ task: "mini-sql-planner", arm: "scuttle-stack", grade: passing }),
  ];

  it("compares only runs that both arms finished", () => {
    const summary = buildHardSummary(results);
    expect(summary.pairedRuns).toBe(1);
    expect(summary.arms["scuttle-stack"].runs).toBe(1);
    expect(summary.arms["raw-opus"]).toMatchObject({
      assertionsPassed: 0,
      assertionsTotal: 10,
      strictPasses: 0,
      strictPassRate: 0,
    });
  });

  it("totals assertions, cost, cache, subagents and skills per arm", () => {
    const scuttle = buildHardSummary(results).arms["scuttle-stack"];
    expect(scuttle).toMatchObject({
      assertionPassRate: 1,
      strictPassRate: 1,
      subagents: 2,
      apiCalls: 10,
    });
    expect(scuttle.skillsUsed).toEqual({ tdd: 2, go: 1 });
    expect(scuttle.byModel.opus.cacheHitRate).toBe(0.9);
    expect(scuttle.byModel.sonnet.requests).toBe(0);
    expect(scuttle.wallClockMs).toEqual({ total: 120_000, median: 120_000 });
    expect(scuttle.perTask["ledger-outbox"]).toMatchObject({
      runs: 1,
      passed: 10,
      total: 10,
      strictPasses: 1,
    });
  });

  it("renders a markdown report with summary, per-task and per-run tables", () => {
    const summary = buildHardSummary(results);
    const md = renderHardMarkdown({
      title: "T",
      meta: { Run: "r1" },
      tasks: ["ledger-outbox"],
      summary,
      results,
    });
    expect(md).toContain("- **Run:** r1");
    expect(md).toContain("| Hidden assertions passed | 0/10 (0.0%) | 10/10 (100.0%) |");
    expect(md).toContain("| Skills used | none | tdd×2, go×1 |");
    expect(md).toContain("| ledger-outbox | 0/10 | 0/1 |");
  });

  it("round-trips a checkpoint through JSON", () => {
    const original = results[1]!;
    expect(parseHardTaskResult(JSON.parse(JSON.stringify(original)))).toEqual(original);
    expect(() => parseHardTaskResult({ ...original, arm: "codex" })).toThrow(/unknown arm/);
  });
});
