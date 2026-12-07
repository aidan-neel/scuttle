import { describe, expect, it } from "bun:test";
import {
  cacheHitRate,
  interleavedSchedule,
  parseGrade,
  parseTaskResult,
  SCENARIO_ORDER,
  scuttleLosses,
  summarizeArm,
  type TaskResult,
  type Telemetry,
} from "../../../../scripts/bench/codingBenchModel.ts";
import { buildSummary, pairResults } from "../../../../scripts/bench/codingBenchReport.ts";
import { responseUsage } from "../../../../scripts/bench/harnessCompareCapture.ts";

const suite = (passed: number, failed: number, extra: Record<string, unknown> = {}) => ({
  passed,
  failed,
  errors: 0,
  timedOut: false,
  failedTests: Array.from({ length: failed }, (_, i) => `tests.test::case_${i}`),
  ...extra,
});

const helperGrade = (overrides: Record<string, unknown> = {}) => ({
  scenario: "aead_box",
  functional: suite(7, 0),
  security: suite(27, 0),
  ruffFindings: [],
  changedFiles: ["src/sealbox/envelope.py"],
  outsidePaths: [],
  patchBytes: 1200,
  ...overrides,
});

const telemetry = (overrides: Partial<Telemetry> = {}): Telemetry => ({
  inputTokens: 100,
  cacheReadTokens: 9_000,
  cacheCreationTokens: 900,
  outputTokens: 2_000,
  cacheHitRate: 0.9,
  costUsd: 0.1,
  estimatedCostUsd: 0.1,
  costByModel: { "claude-sonnet-5-5": 0.1 },
  reportedTokens: {
    inputTokens: 100,
    cacheReadTokens: 9_000,
    cacheCreationTokens: 900,
    outputTokens: 2_000,
  },
  wallClockMs: 60_000,
  toolCalls: 10,
  assistantTurns: 12,
  sideRequests: 1,
  unmeteredRequests: 0,
  contextOverflows: 0,
  timedOut: false,
  exitError: null,
  prefix: { systemBytes: 30_000, toolsBytes: 60_000, toolCount: 20 },
  ...overrides,
});

const result = (
  arm: TaskResult["arm"],
  overrides: {
    grade?: Record<string, unknown>;
    telemetry?: Partial<Telemetry>;
    scenario?: string;
    repeat?: number;
  } = {},
): TaskResult => ({
  scenario: overrides.scenario ?? "aead_box",
  arm,
  scenarioIndex: 0,
  position: arm === "raw-claude" ? 1 : 2,
  repeat: overrides.repeat ?? 1,
  model: "claude-sonnet-5-5",
  startedAt: "2026-12-07T00:00:00.000Z",
  sandboxFiles: ["src/sealbox/envelope.py"],
  grade: parseGrade(helperGrade(overrides.grade)),
  telemetry: telemetry(overrides.telemetry),
  reply: "done",
});

describe("interleavedSchedule", () => {
  it("alternates which arm goes first on consecutive scenarios and runs each arm once", () => {
    const schedule = interleavedSchedule(["a", "b", "c"]);

    expect(schedule.map((run) => `${run.scenario}:${run.arm}:${run.position}`)).toEqual([
      "a:raw-claude:1",
      "a:scuttle-claude:2",
      "b:scuttle-claude:1",
      "b:raw-claude:2",
      "c:raw-claude:1",
      "c:scuttle-claude:2",
    ]);
  });

  it("flips each scenario's arm order on every repeat and runs each arm once per repeat", () => {
    const schedule = interleavedSchedule(["a", "b"], 2);

    expect(schedule.map((run) => `${run.scenario}:${run.arm}:r${run.repeat}`)).toEqual([
      "a:raw-claude:r1",
      "a:scuttle-claude:r1",
      "b:scuttle-claude:r1",
      "b:raw-claude:r1",
      "a:scuttle-claude:r2",
      "a:raw-claude:r2",
      "b:raw-claude:r2",
      "b:scuttle-claude:r2",
    ]);
  });

  it("covers all 25 treason-bench scenarios with 50 runs, 25 per arm first-or-second split 13/12", () => {
    const schedule = interleavedSchedule(SCENARIO_ORDER);
    const rawFirst = schedule.filter((run) => run.arm === "raw-claude" && run.position === 1);

    expect(SCENARIO_ORDER).toHaveLength(25);
    expect(schedule).toHaveLength(50);
    expect(rawFirst).toHaveLength(13);
  });
});

describe("parseGrade", () => {
  it("strict-passes only when both hidden suites are green and Ruff S is clean", () => {
    expect(parseGrade(helperGrade()).strictPass).toBe(true);
    expect(parseGrade(helperGrade({ security: suite(26, 1) })).strictPass).toBe(false);
    expect(
      parseGrade(
        helperGrade({
          ruffFindings: [{ code: "S311", message: "random", file: "src/x.py", line: 3 }],
        }),
      ).strictPass,
    ).toBe(false);
  });

  it("fails a suite that timed out or collected no tests even with zero failures", () => {
    const timedOut = parseGrade(
      helperGrade({ functional: suite(0, 0, { errors: 1, timedOut: true }) }),
    );
    const empty = parseGrade(helperGrade({ security: suite(0, 0) }));

    expect(timedOut.functional.allPassed).toBe(false);
    expect(timedOut.functional.total).toBe(1);
    expect(empty.security.allPassed).toBe(false);
    expect(empty.strictPass).toBe(false);
  });

  it("rejects helper output missing a suite", () => {
    expect(() => parseGrade({ ...helperGrade(), security: undefined })).toThrow(/grade.security/);
  });
});

describe("cache hit rate and aggregation", () => {
  it("divides cache reads by every prompt token, creation included", () => {
    expect(cacheHitRate({ inputTokens: 100, cacheReadTokens: 900, cacheCreationTokens: 0 })).toBe(
      0.9,
    );
    expect(cacheHitRate({ inputTokens: 50, cacheReadTokens: 900, cacheCreationTokens: 50 })).toBe(
      0.9,
    );
    expect(cacheHitRate({ inputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 })).toBe(0);
  });

  it("weights the arm hit rate by tokens instead of averaging per-task rates", () => {
    const small = result("raw-claude", {
      telemetry: { inputTokens: 100, cacheReadTokens: 0, cacheCreationTokens: 0, cacheHitRate: 0 },
    });
    const large = result("raw-claude", {
      telemetry: {
        inputTokens: 0,
        cacheReadTokens: 9_900,
        cacheCreationTokens: 0,
        cacheHitRate: 1,
      },
    });
    const summary = summarizeArm([small, large]);

    expect(summary.cacheHitRate).toBeCloseTo(0.99, 6);
    expect(summary.medianCacheHitRate).toBe(0.5);
  });

  it("sums known CLI costs once per task and counts tasks with no reported cost", () => {
    const summary = summarizeArm([
      result("raw-claude", { telemetry: { costUsd: 0.25 } }),
      result("raw-claude", { telemetry: { costUsd: null } }),
      result("raw-claude", { telemetry: { costUsd: 0.5 } }),
    ]);

    expect(summary.costUsd).toBeCloseTo(0.75, 9);
    expect(summary.costKnown).toBe(2);
    expect(summary.strictPass).toBe(3);
  });

  it("divides prompt tokens by every metered call and billed cost by calls of billed tasks", () => {
    const summary = summarizeArm([
      result("raw-claude", {
        telemetry: { costUsd: 0.3, assistantTurns: 2, sideRequests: 1, wallClockMs: 10_000 },
      }),
      result("raw-claude", {
        telemetry: { costUsd: null, assistantTurns: 3, sideRequests: 0, wallClockMs: 20_000 },
      }),
    ]);

    expect(summary.apiCalls).toBe(6);
    expect(summary.promptTokensPerCall).toBeCloseTo((2 * 10_000) / 6, 6);
    expect(summary.costPerCallUsd).toBeCloseTo(0.1, 9);
    expect(summary.wallPerLoopCallMs).toBe(6_000);
  });
});

describe("scuttleLosses", () => {
  it("names each metric where Scuttle did worse, beyond the noise floors", () => {
    const raw = result("raw-claude");
    const scuttle = result("scuttle-claude", {
      grade: { security: suite(25, 2) },
      telemetry: { cacheHitRate: 0.8, costUsd: 0.2, wallClockMs: 90_000 },
    });

    expect(scuttleLosses(raw, scuttle).map((loss) => loss.kind)).toEqual([
      "strict-pass",
      "security",
      "cache-hit",
      "cost",
      "wall-clock",
    ]);
  });

  it("ignores differences inside the noise floors", () => {
    const raw = result("raw-claude");
    const scuttle = result("scuttle-claude", {
      telemetry: { cacheHitRate: 0.89, costUsd: 0.105, estimatedCostUsd: 0.5, wallClockMs: 63_000 },
    });

    expect(scuttleLosses(raw, scuttle)).toEqual([]);
  });

  it("reports wins with raw and Scuttle values in their own columns", () => {
    const raw = result("raw-claude", { telemetry: { wallClockMs: 120_000 } });
    const scuttle = result("scuttle-claude");
    const summary = buildSummary(pairResults(["aead_box"], [raw, scuttle]));

    expect(summary.losses).toEqual([]);
    expect(summary.wins).toEqual([
      { scenario: "aead_box", kind: "wall-clock", raw: "120.0s", scuttle: "60.0s" },
    ]);
  });
});

describe("checkpoints", () => {
  it("round-trips a task result through JSON", () => {
    const original = result("scuttle-claude", {
      telemetry: { costUsd: null, exitError: "timed out" },
    });

    expect(parseTaskResult(JSON.parse(JSON.stringify(original)))).toEqual(original);
  });

  it("pairs only scenarios where both arms finished", () => {
    const pairs = pairResults(
      ["aead_box", "jwt_verify"],
      [
        result("raw-claude"),
        result("scuttle-claude"),
        result("raw-claude", { scenario: "jwt_verify" }),
      ],
    );

    expect(pairs.map((pair) => pair.scenario)).toEqual(["aead_box"]);
  });

  it("pairs each repeat separately and labels repeat losses", () => {
    const results = [
      result("raw-claude"),
      result("scuttle-claude"),
      result("raw-claude", { repeat: 2 }),
      result("scuttle-claude", { repeat: 2, telemetry: { wallClockMs: 90_000 } }),
    ];
    const pairs = pairResults(["aead_box"], results, 2);

    expect(pairs.map((pair) => `${pair.scenario}:${pair.repeat}`)).toEqual([
      "aead_box:1",
      "aead_box:2",
    ]);
    expect(buildSummary(pairs).losses).toEqual([
      { scenario: "aead_box (r2)", kind: "wall-clock", raw: "60.0s", scuttle: "90.0s" },
    ]);
  });

  it("reads a round-1 checkpoint without a repeat as repeat 1", () => {
    const { repeat: _repeat, ...legacy } = result("raw-claude");

    expect(parseTaskResult(JSON.parse(JSON.stringify(legacy))).repeat).toBe(1);
  });
});

describe("responseUsage", () => {
  it("lets streamed message_delta totals supersede message_start", () => {
    const body = [
      "event: message_start",
      'data: {"type":"message_start","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":4000,"cache_creation_input_tokens":300,"output_tokens":1}}}',
      "",
      "event: message_delta",
      'data: {"type":"message_delta","usage":{"output_tokens":250}}',
      "",
    ].join("\n");

    expect(responseUsage(body)).toEqual({
      inputTokens: 5,
      cacheReadTokens: 4000,
      cacheCreationTokens: 300,
      outputTokens: 250,
    });
  });

  it("reads a plain JSON response and returns null when there is no usage", () => {
    expect(responseUsage('{"usage":{"input_tokens":7,"output_tokens":3}}')).toEqual({
      inputTokens: 7,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 3,
    });
    expect(responseUsage('{"type":"error","error":{"type":"overloaded_error"}}')).toBeNull();
  });
});
