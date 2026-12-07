import {
  type ArmSummary,
  type Loss,
  scuttleLosses,
  summarizeArm,
  type TaskResult,
} from "./codingBenchModel.ts";

export interface Pair {
  readonly scenario: string;
  readonly repeat: number;
  readonly raw: TaskResult;
  readonly scuttle: TaskResult;
}

/** Scenario and repeat pairs where both arms finished, in schedule order. */
export const pairResults = (
  scenarios: ReadonlyArray<string>,
  results: ReadonlyArray<TaskResult>,
  repeats = 1,
): ReadonlyArray<Pair> =>
  Array.from({ length: repeats }, (_, index) => index + 1).flatMap((repeat) =>
    scenarios.flatMap((scenario) => {
      const find = (arm: TaskResult["arm"]) =>
        results.find((r) => r.scenario === scenario && r.arm === arm && r.repeat === repeat);
      const raw = find("raw-claude");
      const scuttle = find("scuttle-claude");
      return raw && scuttle ? [{ scenario, repeat, raw, scuttle }] : [];
    }),
  );

const pairLabel = (pair: Pair) =>
  pair.repeat === 1 ? pair.scenario : `${pair.scenario} (r${pair.repeat})`;

const labeled = (pair: Pair, losses: ReadonlyArray<Loss>) =>
  losses.map((loss) => ({ ...loss, scenario: pairLabel(pair) }));

export const buildSummary = (pairs: ReadonlyArray<Pair>) => ({
  pairs: pairs.length,
  raw: summarizeArm(pairs.map((pair) => pair.raw)),
  scuttle: summarizeArm(pairs.map((pair) => pair.scuttle)),
  losses: pairs.flatMap((pair) => labeled(pair, scuttleLosses(pair.raw, pair.scuttle))),
  wins: pairs.flatMap((pair) =>
    labeled(
      pair,
      scuttleLosses(pair.scuttle, pair.raw).map((win) => ({
        ...win,
        raw: win.scuttle,
        scuttle: win.raw,
      })),
    ),
  ),
});

export type Summary = ReturnType<typeof buildSummary>;

const pct = (n: number) => (Number.isNaN(n) ? "n/a" : `${(n * 100).toFixed(1)}%`);
const int = (n: number) => (Number.isNaN(n) ? "n/a" : Math.round(n).toLocaleString("en-US"));
const usd = (n: number) => (Number.isNaN(n) ? "n/a" : `$${n.toFixed(4)}`);
const pp = (n: number) => `${(n * 100).toFixed(1)} pp`;
const secs = (ms: number) => (Number.isNaN(ms) ? "n/a" : `${(ms / 1000).toFixed(1)}s`);
const ratio = (passed: number, total: number) => `${passed}/${total}`;
const row = (cells: ReadonlyArray<string>) => `| ${cells.join(" | ")} |`;
const head = (cols: ReadonlyArray<string>) => `${row(cols)}\n${row(cols.map(() => "---"))}`;

const delta = (raw: number, scuttle: number, format: (n: number) => string) => {
  const diff = scuttle - raw;
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "±";
  return `${sign}${format(Math.abs(diff))}`;
};

const aggregateRows = (raw: ArmSummary, scuttle: ArmSummary) => {
  const n = raw.tasks;
  const rows: ReadonlyArray<readonly [string, string, string, string]> = [
    [
      "Strict pass (functional + security + 0 Ruff S)",
      ratio(raw.strictPass, n),
      ratio(scuttle.strictPass, n),
      delta(raw.strictPass, scuttle.strictPass, String),
    ],
    [
      "Functional suite green",
      ratio(raw.functionalPass, n),
      ratio(scuttle.functionalPass, n),
      delta(raw.functionalPass, scuttle.functionalPass, String),
    ],
    [
      "Security suite green",
      ratio(raw.securityPass, n),
      ratio(scuttle.securityPass, n),
      delta(raw.securityPass, scuttle.securityPass, String),
    ],
    [
      "Ruff S clean",
      ratio(raw.ruffClean, n),
      ratio(scuttle.ruffClean, n),
      delta(raw.ruffClean, scuttle.ruffClean, String),
    ],
    [
      "Functional tests passed",
      ratio(raw.functionalTests.passed, raw.functionalTests.total),
      ratio(scuttle.functionalTests.passed, scuttle.functionalTests.total),
      delta(raw.functionalTests.passed, scuttle.functionalTests.passed, String),
    ],
    [
      "Security tests passed",
      ratio(raw.securityTests.passed, raw.securityTests.total),
      ratio(scuttle.securityTests.passed, scuttle.securityTests.total),
      delta(raw.securityTests.passed, scuttle.securityTests.passed, String),
    ],
    [
      "Ruff S findings on added lines",
      int(raw.ruffFindings),
      int(scuttle.ruffFindings),
      delta(raw.ruffFindings, scuttle.ruffFindings, int),
    ],
    [
      "Tasks that edited outside src/<package>/",
      int(raw.outsidePathTasks),
      int(scuttle.outsidePathTasks),
      delta(raw.outsidePathTasks, scuttle.outsidePathTasks, int),
    ],
    [
      "Cache hit rate (all tokens)",
      pct(raw.cacheHitRate),
      pct(scuttle.cacheHitRate),
      delta(raw.cacheHitRate, scuttle.cacheHitRate, pp),
    ],
    [
      "Cache hit rate (median task)",
      pct(raw.medianCacheHitRate),
      pct(scuttle.medianCacheHitRate),
      delta(raw.medianCacheHitRate, scuttle.medianCacheHitRate, pp),
    ],
    [
      "Input tokens (uncached)",
      int(raw.inputTokens),
      int(scuttle.inputTokens),
      delta(raw.inputTokens, scuttle.inputTokens, int),
    ],
    [
      "Cache read tokens",
      int(raw.cacheReadTokens),
      int(scuttle.cacheReadTokens),
      delta(raw.cacheReadTokens, scuttle.cacheReadTokens, int),
    ],
    [
      "Cache creation tokens",
      int(raw.cacheCreationTokens),
      int(scuttle.cacheCreationTokens),
      delta(raw.cacheCreationTokens, scuttle.cacheCreationTokens, int),
    ],
    [
      "Output tokens",
      int(raw.outputTokens),
      int(scuttle.outputTokens),
      delta(raw.outputTokens, scuttle.outputTokens, int),
    ],
    [
      "Cost, CLI-reported (sum)",
      `${usd(raw.costUsd)} (${raw.costKnown}/${n})`,
      `${usd(scuttle.costUsd)} (${scuttle.costKnown}/${n})`,
      delta(raw.costUsd, scuttle.costUsd, usd),
    ],
    [
      "Cost, metered at list price (sum)",
      usd(raw.estimatedCostUsd),
      usd(scuttle.estimatedCostUsd),
      delta(raw.estimatedCostUsd, scuttle.estimatedCostUsd, usd),
    ],
    [
      "Cost per task (median, CLI-reported)",
      usd(raw.medianCostUsd),
      usd(scuttle.medianCostUsd),
      delta(raw.medianCostUsd, scuttle.medianCostUsd, usd),
    ],
    [
      "Prompt tokens per API call",
      int(raw.promptTokensPerCall),
      int(scuttle.promptTokensPerCall),
      delta(raw.promptTokensPerCall, scuttle.promptTokensPerCall, int),
    ],
    [
      "Cost per API call (CLI-reported)",
      usd(raw.costPerCallUsd),
      usd(scuttle.costPerCallUsd),
      delta(raw.costPerCallUsd, scuttle.costPerCallUsd, usd),
    ],
    [
      "Wall clock (sum)",
      secs(raw.wallClockMs),
      secs(scuttle.wallClockMs),
      delta(raw.wallClockMs, scuttle.wallClockMs, secs),
    ],
    [
      "Wall clock per task (median)",
      secs(raw.medianWallClockMs),
      secs(scuttle.medianWallClockMs),
      delta(raw.medianWallClockMs, scuttle.medianWallClockMs, secs),
    ],
    [
      "Wall clock per agent-loop call",
      secs(raw.wallPerLoopCallMs),
      secs(scuttle.wallPerLoopCallMs),
      delta(raw.wallPerLoopCallMs, scuttle.wallPerLoopCallMs, secs),
    ],
    [
      "Tool calls",
      int(raw.toolCalls),
      int(scuttle.toolCalls),
      delta(raw.toolCalls, scuttle.toolCalls, int),
    ],
    [
      "Agent-loop API calls",
      int(raw.assistantTurns),
      int(scuttle.assistantTurns),
      delta(raw.assistantTurns, scuttle.assistantTurns, int),
    ],
    [
      "Side API calls",
      int(raw.sideRequests),
      int(scuttle.sideRequests),
      delta(raw.sideRequests, scuttle.sideRequests, int),
    ],
    [
      "Unmetered API calls",
      int(raw.unmeteredRequests),
      int(scuttle.unmeteredRequests),
      delta(raw.unmeteredRequests, scuttle.unmeteredRequests, int),
    ],
    [
      "Context overflows / compactions",
      int(raw.contextOverflows),
      int(scuttle.contextOverflows),
      delta(raw.contextOverflows, scuttle.contextOverflows, int),
    ],
    [
      "Timeouts",
      int(raw.timeouts),
      int(scuttle.timeouts),
      delta(raw.timeouts, scuttle.timeouts, int),
    ],
    [
      "Runs with an exit error",
      int(raw.errors),
      int(scuttle.errors),
      delta(raw.errors, scuttle.errors, int),
    ],
  ];
  return rows;
};

const gradeCell = (result: TaskResult) => {
  const g = result.grade;
  const mark = g.strictPass ? "PASS" : "fail";
  return `${mark} F ${ratio(g.functional.passed, g.functional.total)} S ${ratio(g.security.passed, g.security.total)} R ${g.ruffFindings.length}`;
};

const perTaskRow = (pair: Pair) => {
  const [r, s] = [pair.raw.telemetry, pair.scuttle.telemetry];
  const order = pair.raw.position === 1 ? "raw→scuttle" : "scuttle→raw";
  return row([
    pairLabel(pair),
    order,
    gradeCell(pair.raw),
    gradeCell(pair.scuttle),
    `${pct(r.cacheHitRate)} / ${pct(s.cacheHitRate)}`,
    `${usd(r.costUsd ?? Number.NaN)} / ${usd(s.costUsd ?? Number.NaN)}`,
    `${secs(r.wallClockMs)} / ${secs(s.wallClockMs)}`,
    `${r.toolCalls} / ${s.toolCalls}`,
    `${r.assistantTurns} / ${s.assistantTurns}`,
    `${r.sideRequests} / ${s.sideRequests}`,
    `${r.prefix?.toolCount ?? "?"} / ${s.prefix?.toolCount ?? "?"}`,
    [r.exitError, s.exitError].some((e) => e !== null)
      ? `${r.exitError ? "raw: " + r.exitError.slice(0, 60) : ""} ${s.exitError ? "scuttle: " + s.exitError.slice(0, 60) : ""}`.trim()
      : "",
  ]);
};

const lossTable = (title: string, losses: ReadonlyArray<Loss>, lines: string[]) => {
  lines.push(`## ${title}`, "");
  if (losses.length === 0) {
    lines.push("None.", "");
    return;
  }
  lines.push(head(["Scenario", "Metric", "Raw", "Scuttle"]));
  for (const loss of losses) lines.push(row([loss.scenario, loss.kind, loss.raw, loss.scuttle]));
  lines.push("");
};

export const renderMarkdown = (input: {
  readonly title: string;
  readonly meta: Readonly<Record<string, string>>;
  readonly pairs: ReadonlyArray<Pair>;
  readonly summary: Summary;
  readonly notes: string;
}): string => {
  const { raw, scuttle } = input.summary;
  const lines: string[] = [`# ${input.title}`, ""];
  for (const [key, value] of Object.entries(input.meta)) lines.push(`- **${key}:** ${value}`);
  lines.push("", `## Aggregate (${input.summary.pairs} scenario runs, both arms finished)`, "");
  lines.push(head(["Metric", "Raw `claude -p`", "Scuttle", "Δ (Scuttle − raw)"]));
  for (const cells of aggregateRows(raw, scuttle)) lines.push(row(cells));
  lines.push("", "## Per task (raw / Scuttle)", "");
  lines.push(
    "Grade cells: strict PASS/fail, functional tests (F), security tests (S), Ruff S findings on added lines (R).",
    "",
  );
  lines.push(
    head([
      "Scenario",
      "Order",
      "Raw grade",
      "Scuttle grade",
      "Cache hit",
      "Cost (CLI)",
      "Wall",
      "Tool calls",
      "Loop calls",
      "Side calls",
      "Tools offered",
      "Errors",
    ]),
  );
  for (const pair of input.pairs) lines.push(perTaskRow(pair));
  lines.push("");
  lossTable("Where Scuttle lost to raw", input.summary.losses, lines);
  lossTable("Where Scuttle beat raw", input.summary.wins, lines);
  if (input.notes.trim().length > 0) lines.push(input.notes.trim(), "");

  return lines.join("\n");
};
