import { median } from "./codingBenchModel.ts";
import {
  addUsage,
  emptyUsageByModel,
  HARD_ARMS,
  type HardArm,
  MODEL_FAMILIES,
  type ModelFamily,
  type ModelUsage,
  totalUsage,
  type UsageByModel,
} from "./hardCodingBenchModel.ts";
import type { ProRunResult, SliceTask } from "./sweBenchProModel.ts";
import { shortId } from "./sweBenchProSlice.ts";

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);

export interface ProArmReport {
  readonly runs: number;
  readonly resolved: number;
  readonly failToPass: { readonly passed: number; readonly total: number };
  readonly passToPass: { readonly passed: number; readonly total: number };
  readonly byModel: UsageByModel;
  readonly total: ModelUsage;
  readonly reportedCostUsd: number;
  readonly wallClockMs: { readonly total: number; readonly median: number };
  readonly subagents: number;
  readonly skillsUsed: Readonly<Record<string, number>>;
  readonly apiCalls: number;
  readonly toolCalls: number;
  readonly containerExecs: number;
  readonly webAccess: number;
  readonly contextOverflows: number;
  readonly timeouts: number;
  readonly patchApplyFailures: number;
}

/** Folds one arm's runs: resolve counts, test counts, per-model tokens, cost and cache hits. */
export const summarizeProArm = (results: ReadonlyArray<ProRunResult>): ProArmReport => {
  const t = results.map((r) => r.telemetry);
  const fold = (family: ModelFamily) =>
    t.reduce((acc, x) => addUsage(acc, x.byModel[family]), emptyUsageByModel()[family]);
  const byModel: UsageByModel = {
    opus: fold("opus"),
    sonnet: fold("sonnet"),
    haiku: fold("haiku"),
    other: fold("other"),
  };
  const skillsUsed: Record<string, number> = {};
  for (const skill of t.flatMap((x) => x.skillsUsed))
    skillsUsed[skill] = (skillsUsed[skill] ?? 0) + 1;
  const pair = (pick: (r: ProRunResult) => { passed: number; total: number }) => ({
    passed: sum(results.map((r) => pick(r).passed)),
    total: sum(results.map((r) => pick(r).total)),
  });
  return {
    runs: results.length,
    resolved: results.filter((r) => r.grader.grade.resolved).length,
    failToPass: pair((r) => r.grader.grade.failToPass),
    passToPass: pair((r) => r.grader.grade.passToPass),
    byModel,
    total: totalUsage(byModel),
    reportedCostUsd: sum(t.map((x) => x.reportedCostUsd ?? 0)),
    wallClockMs: {
      total: sum(t.map((x) => x.wallClockMs)),
      median: median(t.map((x) => x.wallClockMs)),
    },
    subagents: sum(t.map((x) => x.subagents)),
    skillsUsed,
    apiCalls: sum(t.map((x) => x.apiCalls)),
    toolCalls: sum(t.map((x) => x.toolCalls)),
    containerExecs: sum(results.map((r) => r.containerExecs)),
    webAccess: sum(results.map((r) => r.webAccess)),
    contextOverflows: sum(t.map((x) => x.contextOverflows)),
    timeouts: t.filter((x) => x.timedOut).length,
    patchApplyFailures: results.filter((r) => !r.grader.patchApplied).length,
  };
};

export interface ProSummary {
  readonly arms: Readonly<Record<HardArm, ProArmReport>>;
  /** Tasks both arms finished; only these are compared. */
  readonly pairedTasks: ReadonlyArray<string>;
}

export const buildProSummary = (results: ReadonlyArray<ProRunResult>): ProSummary => {
  const tasksOf = (arm: HardArm) =>
    new Set(results.filter((r) => r.arm === arm).map((r) => r.task));
  const raw = tasksOf("raw-opus");
  const paired = [...tasksOf("scuttle-stack")].filter((task) => raw.has(task));
  const armResults = (arm: HardArm) =>
    results.filter((r) => r.arm === arm && paired.includes(r.task));
  return {
    arms: {
      "raw-opus": summarizeProArm(armResults("raw-opus")),
      "scuttle-stack": summarizeProArm(armResults("scuttle-stack")),
    },
    pairedTasks: paired,
  };
};

const pct = (part: number, whole: number) =>
  whole === 0 ? "n/a" : `${((part / whole) * 100).toFixed(1)}%`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const int = (n: number) => Math.round(n).toLocaleString("en-US");
const secs = (ms: number) => (Number.isNaN(ms) ? "n/a" : `${(ms / 1000).toFixed(0)}s`);
const ktok = (n: number) => `${(n / 1000).toFixed(0)}k`;
const row = (cells: ReadonlyArray<string>) => `| ${cells.join(" | ")} |`;
const table = (cols: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>) =>
  [row(cols), row(cols.map(() => "---")), ...rows.map(row)].join("\n");

const armRows = (arms: ProSummary["arms"]) => {
  const metric = (label: string, f: (a: ProArmReport) => string) => [
    label,
    ...HARD_ARMS.map((arm) => f(arms[arm])),
  ];
  const families = MODEL_FAMILIES.filter((f) => f !== "other");
  return [
    metric("Resolved", (a) => `**${a.resolved}/${a.runs}** (${pct(a.resolved, a.runs)})`),
    metric("fail_to_pass passed", (a) => `${a.failToPass.passed}/${a.failToPass.total}`),
    metric("pass_to_pass passed", (a) => `${a.passToPass.passed}/${a.passToPass.total}`),
    metric("Cost (list price, metered)", (a) => usd(a.total.costUsd)),
    ...families.map((f) => metric(`Cost, ${f}`, (a) => usd(a.byModel[f].costUsd))),
    metric("Cost (harness-reported)", (a) => usd(a.reportedCostUsd)),
    ...families.map((f) =>
      metric(`Tokens ${f} (in / cache read / cache write / out)`, (a) => {
        const u = a.byModel[f];
        return u.requests === 0
          ? "—"
          : `${ktok(u.inputTokens)} / ${ktok(u.cacheReadTokens)} / ${ktok(u.cacheCreationTokens)} / ${ktok(u.outputTokens)}`;
      }),
    ),
    metric("Requests opus / sonnet / haiku", (a) =>
      families.map((f) => int(a.byModel[f].requests)).join(" / "),
    ),
    metric("Prompt cache hit rate", (a) => pct(a.total.cacheHitRate, 1)),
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
    metric("Container exec calls", (a) => int(a.containerExecs)),
    metric("Tool calls / API calls", (a) => `${int(a.toolCalls)} / ${int(a.apiCalls)}`),
    metric("Context overflows", (a) => int(a.contextOverflows)),
    metric("Timeouts", (a) => int(a.timeouts)),
    metric("Patches that failed to apply", (a) => int(a.patchApplyFailures)),
    metric("Web or upstream access in trace", (a) => int(a.webAccess)),
  ];
};

const runCells = (r: ProRunResult | undefined) =>
  r === undefined
    ? ["—", "—", "—", "—", "—", "—"]
    : [
        r.grader.grade.resolved ? "**yes**" : "no",
        `${r.grader.grade.failToPass.passed}/${r.grader.grade.failToPass.total}`,
        `${r.grader.grade.passToPass.passed}/${r.grader.grade.passToPass.total}`,
        usd(r.telemetry.total.costUsd),
        secs(r.telemetry.wallClockMs),
        String(r.telemetry.subagents),
      ];

export const renderProMarkdown = (input: {
  readonly title: string;
  readonly meta: Readonly<Record<string, string>>;
  readonly tasks: ReadonlyArray<SliceTask>;
  readonly summary: ProSummary;
  readonly results: ReadonlyArray<ProRunResult>;
}) => {
  const find = (task: string, arm: HardArm) =>
    input.results.find((r) => r.task === task && r.arm === arm);
  const perTask = input.tasks.map((t) => [
    `${shortId(t.instanceId)} (${t.language})`,
    ...HARD_ARMS.flatMap((arm) => runCells(find(t.instanceId, arm))),
  ]);
  const errors = input.results.flatMap((r) =>
    r.telemetry.exitError || !r.grader.patchApplied || r.grader.timedOut
      ? [
          `- ${shortId(r.task)} ${r.arm}: ${[
            r.telemetry.exitError?.slice(0, 160).replaceAll("\n", " "),
            r.grader.patchApplied ? null : "patch did not apply",
            r.grader.timedOut ? "verifier timed out" : null,
          ]
            .filter(Boolean)
            .join("; ")}`,
        ]
      : [],
  );
  return [
    `# ${input.title}`,
    "",
    ...Object.entries(input.meta).map(([k, v]) => `- **${k}:** ${v}`),
    "",
    `## Summary (${input.summary.pairedTasks.length} paired tasks)`,
    "",
    table(["Metric", ...HARD_ARMS], armRows(input.summary.arms)),
    "",
    "## Per task",
    "",
    table(
      [
        "Task",
        ...HARD_ARMS.flatMap((arm) => [
          `${arm} resolved`,
          "f2p",
          "p2p",
          "cost",
          "wall",
          "subagents",
        ]),
      ],
      perTask,
    ),
    "",
    "## Errors",
    "",
    errors.length === 0 ? "None." : errors.join("\n"),
    "",
  ].join("\n");
};
