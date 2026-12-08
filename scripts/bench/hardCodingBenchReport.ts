import { median } from "./codingBenchModel.ts";
import {
  addUsage,
  emptyUsageByModel,
  HARD_ARMS,
  type HardArm,
  type HardTask,
  type HardTaskResult,
  MODEL_FAMILIES,
  type ModelFamily,
  type ModelUsage,
  totalUsage,
  type UsageByModel,
} from "./hardCodingBenchModel.ts";

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);
const rate = (part: number, whole: number) => (whole === 0 ? Number.NaN : part / whole);

export interface TaskCell {
  readonly runs: number;
  readonly passed: number;
  readonly total: number;
  readonly strictPasses: number;
  readonly costUsd: number;
  readonly wallClockMs: number;
}

export interface ArmReport {
  readonly runs: number;
  readonly assertionsPassed: number;
  readonly assertionsTotal: number;
  readonly assertionPassRate: number;
  readonly strictPasses: number;
  readonly strictPassRate: number;
  readonly perTask: Readonly<Partial<Record<HardTask, TaskCell>>>;
  readonly byModel: UsageByModel;
  readonly total: ModelUsage;
  readonly reportedCostUsd: number;
  readonly wallClockMs: { readonly total: number; readonly median: number };
  readonly subagents: number;
  readonly skillsUsed: Readonly<Record<string, number>>;
  readonly apiCalls: number;
  readonly toolCalls: number;
  readonly contextOverflows: number;
  readonly timeouts: number;
}

export const summarizeHardArm = (results: ReadonlyArray<HardTaskResult>): ArmReport => {
  const t = results.map((r) => r.telemetry);
  const fold = (family: ModelFamily) =>
    t.reduce(
      (acc, telemetry) => addUsage(acc, telemetry.byModel[family]),
      emptyUsageByModel()[family],
    );
  const byModel: UsageByModel = {
    opus: fold("opus"),
    sonnet: fold("sonnet"),
    haiku: fold("haiku"),
    other: fold("other"),
  };
  const perTask: Partial<Record<HardTask, TaskCell>> = {};
  for (const r of results) {
    const cell = perTask[r.task] ?? {
      runs: 0,
      passed: 0,
      total: 0,
      strictPasses: 0,
      costUsd: 0,
      wallClockMs: 0,
    };
    perTask[r.task] = {
      runs: cell.runs + 1,
      passed: cell.passed + r.grade.passed,
      total: cell.total + r.grade.total,
      strictPasses: cell.strictPasses + (r.grade.strictPass ? 1 : 0),
      costUsd: cell.costUsd + r.telemetry.total.costUsd,
      wallClockMs: cell.wallClockMs + r.telemetry.wallClockMs,
    };
  }
  const skillsUsed: Record<string, number> = {};
  for (const skill of t.flatMap((telemetry) => telemetry.skillsUsed))
    skillsUsed[skill] = (skillsUsed[skill] ?? 0) + 1;
  const assertionsPassed = sum(results.map((r) => r.grade.passed));
  const assertionsTotal = sum(results.map((r) => r.grade.total));
  const strictPasses = results.filter((r) => r.grade.strictPass).length;
  return {
    runs: results.length,
    assertionsPassed,
    assertionsTotal,
    assertionPassRate: rate(assertionsPassed, assertionsTotal),
    strictPasses,
    strictPassRate: rate(strictPasses, results.length),
    perTask,
    byModel,
    total: totalUsage(byModel),
    reportedCostUsd: sum(t.map((telemetry) => telemetry.reportedCostUsd ?? 0)),
    wallClockMs: {
      total: sum(t.map((x) => x.wallClockMs)),
      median: median(t.map((x) => x.wallClockMs)),
    },
    subagents: sum(t.map((x) => x.subagents)),
    skillsUsed,
    apiCalls: sum(t.map((x) => x.apiCalls)),
    toolCalls: sum(t.map((x) => x.toolCalls)),
    contextOverflows: sum(t.map((x) => x.contextOverflows)),
    timeouts: t.filter((x) => x.timedOut).length,
  };
};

export interface HardSummary {
  readonly arms: Readonly<Record<HardArm, ArmReport>>;
  /** Tasks and repeats that both arms finished; only these are compared. */
  readonly pairedRuns: number;
}

/** Compares only runs both arms finished, so a half-done benchmark never favors one arm. */
export const buildHardSummary = (results: ReadonlyArray<HardTaskResult>): HardSummary => {
  const key = (r: HardTaskResult) => `${r.task}#${r.repeat}`;
  const keysOf = (arm: HardArm) => new Set(results.filter((r) => r.arm === arm).map(key));
  const raw = keysOf("raw-opus");
  const paired = new Set([...keysOf("scuttle-stack")].filter((k) => raw.has(k)));
  const armResults = (arm: HardArm) => results.filter((r) => r.arm === arm && paired.has(key(r)));
  return {
    arms: {
      "raw-opus": summarizeHardArm(armResults("raw-opus")),
      "scuttle-stack": summarizeHardArm(armResults("scuttle-stack")),
    },
    pairedRuns: paired.size,
  };
};

const pct = (n: number) => (Number.isNaN(n) ? "n/a" : `${(n * 100).toFixed(1)}%`);
const usd = (n: number) => `$${n.toFixed(4)}`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const secs = (ms: number) => (Number.isNaN(ms) ? "n/a" : `${(ms / 1000).toFixed(1)}s`);
const row = (cells: ReadonlyArray<string>) => `| ${cells.join(" | ")} |`;
const table = (cols: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) =>
  [row(cols), row(cols.map(() => "---")), ...rows.map(row)].join("\n");

const armRows = (arms: HardSummary["arms"]): ReadonlyArray<ReadonlyArray<string>> => {
  const metric = (label: string, f: (a: ArmReport) => string) => [
    label,
    ...HARD_ARMS.map((arm) => f(arms[arm])),
  ];
  return [
    metric(
      "Hidden assertions passed",
      (a) => `${a.assertionsPassed}/${a.assertionsTotal} (${pct(a.assertionPassRate)})`,
    ),
    metric("Strict task passes", (a) => `${a.strictPasses}/${a.runs} (${pct(a.strictPassRate)})`),
    metric("Prompt cache hit rate", (a) => pct(a.total.cacheHitRate)),
    ...MODEL_FAMILIES.filter((f) => f !== "other").map((family) =>
      metric(`Cache hit rate, ${family}`, (a) =>
        a.byModel[family].requests === 0 ? "n/a" : pct(a.byModel[family].cacheHitRate),
      ),
    ),
    metric("Cost (list price, metered)", (a) => usd(a.total.costUsd)),
    ...MODEL_FAMILIES.map((family) =>
      metric(`Cost, ${family}`, (a) => usd(a.byModel[family].costUsd)),
    ),
    metric("Cost (harness-reported)", (a) => usd(a.reportedCostUsd)),
    metric("Wall clock, total", (a) => secs(a.wallClockMs.total)),
    metric("Wall clock, median run", (a) => secs(a.wallClockMs.median)),
    metric("Subagents spawned", (a) => int(a.subagents)),
    metric("Skills used", (a) =>
      Object.keys(a.skillsUsed).length === 0
        ? "none"
        : Object.entries(a.skillsUsed)
            .map(([s, n]) => `${s}×${n}`)
            .join(", "),
    ),
    metric("API calls", (a) => int(a.apiCalls)),
    metric("Tool calls", (a) => int(a.toolCalls)),
    metric("Context overflows", (a) => int(a.contextOverflows)),
    metric("Timeouts", (a) => int(a.timeouts)),
  ];
};

const taskRows = (tasks: ReadonlyArray<HardTask>, arms: HardSummary["arms"]) =>
  tasks.map((task) => [
    task,
    ...HARD_ARMS.flatMap((arm) => {
      const cell = arms[arm].perTask[task];
      return cell
        ? [
            `${cell.passed}/${cell.total}`,
            `${cell.strictPasses}/${cell.runs}`,
            usd(cell.costUsd),
            secs(cell.wallClockMs / cell.runs),
          ]
        : ["—", "—", "—", "—"];
    }),
  ]);

export const renderHardMarkdown = (input: {
  readonly title: string;
  readonly meta: Readonly<Record<string, string>>;
  readonly tasks: ReadonlyArray<HardTask>;
  readonly summary: HardSummary;
  readonly results: ReadonlyArray<HardTaskResult>;
}): string => {
  const { summary } = input;
  const runs = input.results.map((r) => [
    r.task,
    String(r.repeat),
    r.arm,
    String(r.position),
    `${r.grade.passed}/${r.grade.total}`,
    r.grade.strictPass ? "yes" : "no",
    usd(r.telemetry.total.costUsd),
    secs(r.telemetry.wallClockMs),
    String(r.telemetry.subagents),
    r.telemetry.exitError
      ? r.telemetry.exitError.slice(0, 80).replaceAll("|", "/").replaceAll("\n", " ")
      : "",
  ]);
  return [
    `# ${input.title}`,
    "",
    ...Object.entries(input.meta).map(([k, v]) => `- **${k}:** ${v}`),
    "",
    `## Summary (${summary.pairedRuns} paired runs)`,
    "",
    table(["Metric", ...HARD_ARMS], armRows(summary.arms)),
    "",
    "## Per task",
    "",
    table(
      [
        "Task",
        ...HARD_ARMS.flatMap((arm) => [
          `${arm} assertions`,
          `${arm} strict`,
          `${arm} cost`,
          `${arm} mean wall`,
        ]),
      ],
      taskRows(input.tasks, summary.arms),
    ),
    "",
    "## Runs",
    "",
    table(
      [
        "Task",
        "Repeat",
        "Arm",
        "Order",
        "Assertions",
        "Strict",
        "Cost",
        "Wall",
        "Subagents",
        "Error",
      ],
      runs,
    ),
    "",
  ].join("\n");
};
