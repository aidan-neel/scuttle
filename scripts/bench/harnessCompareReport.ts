import type { TurnMetrics } from "./harnessCompareSides.ts";
import type { TestRun } from "./harnessCompareTask.ts";

export interface SideRun {
  readonly side: string;
  readonly provider: string;
  readonly rep: number;
  readonly model: string;
  readonly fixtureHead: string;
  readonly turns: ReadonlyArray<TurnMetrics>;
  readonly finalTests: TestRun;
  readonly wallMs: number;
}

export const TARGET_HIT_RATE = 0.97;

interface TokenSums {
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheCreation: number;
  readonly output: number;
}

const sumTokens = (turns: ReadonlyArray<TurnMetrics>): TokenSums => ({
  input: turns.reduce((n, t) => n + t.inputTokens, 0),
  cacheRead: turns.reduce((n, t) => n + t.cacheReadTokens, 0),
  cacheCreation: turns.reduce((n, t) => n + t.cacheCreationTokens, 0),
  output: turns.reduce((n, t) => n + t.outputTokens, 0),
});

/** cacheRead / (input + cacheRead + cacheCreation): the share of prompt tokens served from cache. */
export const hitRate = (sums: TokenSums): number => {
  const prompt = sums.input + sums.cacheRead + sums.cacheCreation;
  return prompt === 0 ? 0 : sums.cacheRead / prompt;
};

const median = (values: ReadonlyArray<number>): number => {
  if (values.length === 0) return Number.NaN;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const range = (values: ReadonlyArray<number>) => ({
  min: Math.min(...values),
  max: Math.max(...values),
});

export const summarizeRun = (run: SideRun) => {
  const all = sumTokens(run.turns);
  const steady = sumTokens(run.turns.slice(1));
  const costs = run.turns.map((t) => t.costUsd);

  return {
    overallHitRate: hitRate(all),
    steadyHitRate: hitRate(steady),
    tokens: { ...all, total: all.input + all.cacheRead + all.cacheCreation + all.output },
    costUsd: costs.every((c) => c !== null) ? costs.reduce((a, b) => a! + b!, 0) : null,
    wallMs: run.wallMs,
    toolCalls: run.turns.reduce((n, t) => n + t.toolCalls, 0),
    turnsPassed: run.turns.filter((t) => t.check.ok).length,
    errors: run.turns.filter((t) => t.error !== null).length,
    overflows: run.turns.reduce((n, t) => n + t.overflows, 0),
    finalTestsOk: run.finalTests.ok,
    prefixStableTurns: run.turns.filter((t) => t.prefix?.prefixStable === true).length,
    historyRewrites: run.turns.filter(
      (t) => t.prefix !== null && t.prefix.historyKept < t.prefix.historyBefore,
    ).length,
  };
};

export const summarizeSide = (runs: ReadonlyArray<SideRun>) => {
  const per = runs.map(summarizeRun);
  const pick = (f: (s: (typeof per)[number]) => number) => {
    const values = per.map(f);
    return { median: median(values), ...range(values) };
  };
  const turnCount = runs[0]?.turns.length ?? 0;
  const perTurn = Array.from({ length: turnCount }, (_, i) => {
    const turns = runs.map((run) => run.turns[i]!).filter(Boolean);
    return {
      turn: i + 1,
      id: turns[0]?.id ?? "",
      hitRate: median(turns.map((t) => hitRate(sumTokens([t])))),
      input: median(turns.map((t) => t.inputTokens)),
      cacheRead: median(turns.map((t) => t.cacheReadTokens)),
      cacheCreation: median(turns.map((t) => t.cacheCreationTokens)),
      output: median(turns.map((t) => t.outputTokens)),
      wallMs: median(turns.map((t) => t.wallMs)),
      toolCalls: median(turns.map((t) => t.toolCalls)),
      passed: turns.filter((t) => t.check.ok).length,
      systemBytes: median(turns.flatMap((t) => (t.prefix ? [t.prefix.systemBytes] : []))),
      toolsBytes: median(turns.flatMap((t) => (t.prefix ? [t.prefix.toolsBytes] : []))),
      toolCount: median(turns.flatMap((t) => (t.prefix ? [t.prefix.toolCount] : []))),
      injectedSystemBytes: median(
        turns.flatMap((t) => (t.prefix ? [t.prefix.injectedSystemBytes] : [])),
      ),
    };
  });

  return {
    runs: runs.length,
    overallHitRate: pick((s) => s.overallHitRate),
    steadyHitRate: pick((s) => s.steadyHitRate),
    input: pick((s) => s.tokens.input),
    cacheRead: pick((s) => s.tokens.cacheRead),
    cacheCreation: pick((s) => s.tokens.cacheCreation),
    output: pick((s) => s.tokens.output),
    total: pick((s) => s.tokens.total),
    costUsd: per.every((s) => s.costUsd !== null) ? pick((s) => s.costUsd!) : null,
    wallMs: pick((s) => s.wallMs),
    toolCalls: pick((s) => s.toolCalls),
    turnsPassed: per.reduce((n, s) => n + s.turnsPassed, 0),
    turnsTotal: runs.reduce((n, run) => n + run.turns.length, 0),
    errors: per.reduce((n, s) => n + s.errors, 0),
    overflows: per.reduce((n, s) => n + s.overflows, 0),
    finalTestsOk: per.filter((s) => s.finalTestsOk).length,
    prefixStableTurns: per.reduce((n, s) => n + s.prefixStableTurns, 0),
    historyRewrites: per.reduce((n, s) => n + s.historyRewrites, 0),
    perTurn,
  };
};

type SideSummary = ReturnType<typeof summarizeSide>;

const pct = (value: number) => (Number.isNaN(value) ? "n/a" : `${(value * 100).toFixed(2)}%`);
const int = (value: number) =>
  Number.isNaN(value) ? "n/a" : Math.round(value).toLocaleString("en-US");
const spread = (s: { median: number; min: number; max: number }, f: (n: number) => string) =>
  `${f(s.median)} (${f(s.min)}–${f(s.max)})`;
const usd = (n: number) => `$${n.toFixed(4)}`;
const secs = (n: number) => `${(n / 1000).toFixed(1)}s`;

export const renderMarkdown = (input: {
  readonly title: string;
  readonly meta: Readonly<Record<string, string>>;
  readonly sides: ReadonlyArray<{ readonly side: string; readonly summary: SideSummary }>;
  readonly notes: ReadonlyArray<string>;
}): string => {
  const head = (cols: ReadonlyArray<string>) =>
    `| ${cols.join(" | ")} |\n| ${cols.map(() => "---").join(" | ")} |`;
  const lines: string[] = [`# ${input.title}`, ""];
  for (const [key, value] of Object.entries(input.meta)) lines.push(`- **${key}:** ${value}`);
  lines.push("", "## Summary (median of runs, range in parentheses)", "");
  lines.push(
    head([
      "Side",
      "Runs",
      "Hit rate overall",
      "Hit rate turns 2..N",
      ">= 97%?",
      "Input",
      "Cache read",
      "Cache create",
      "Output",
      "Total tokens",
      "Cost USD",
      "Wall clock",
      "Tool calls",
      "Turns passed",
      "Errors",
      "Overflows",
    ]),
  );
  for (const { side, summary: s } of input.sides) {
    lines.push(
      `| ${side} | ${s.runs} | ${spread(s.overallHitRate, pct)} | ${spread(s.steadyHitRate, pct)} | ${s.steadyHitRate.median >= TARGET_HIT_RATE ? "yes" : "no"} | ${int(s.input.median)} | ${int(s.cacheRead.median)} | ${int(s.cacheCreation.median)} | ${int(s.output.median)} | ${int(s.total.median)} | ${s.costUsd ? spread(s.costUsd, usd) : "n/a"} | ${spread(s.wallMs, secs)} | ${int(s.toolCalls.median)} | ${s.turnsPassed}/${s.turnsTotal} | ${s.errors} | ${s.overflows} |`,
    );
  }
  lines.push("", "## Per turn (median across runs)", "");
  for (const { side, summary: s } of input.sides) {
    lines.push(`### ${side}`, "");
    lines.push(
      head([
        "Turn",
        "Hit rate",
        "Input",
        "Cache read",
        "Cache create",
        "Output",
        "Wall",
        "Tools",
        "Passed",
        "System bytes",
        "Tool schema bytes (count)",
        "Injected system-msg bytes",
      ]),
    );
    for (const t of s.perTurn) {
      lines.push(
        `| ${t.turn} ${t.id} | ${pct(t.hitRate)} | ${int(t.input)} | ${int(t.cacheRead)} | ${int(t.cacheCreation)} | ${int(t.output)} | ${secs(t.wallMs)} | ${int(t.toolCalls)} | ${t.passed}/${s.runs} | ${int(t.systemBytes)} | ${int(t.toolsBytes)} (${int(t.toolCount)}) | ${int(t.injectedSystemBytes)} |`,
      );
    }
    lines.push(
      "",
      `Prefix-stable turns (system + tools byte-identical to turn 1): ${s.prefixStableTurns}/${s.turnsTotal}. History rewrites (turn N's first request does not extend turn N-1's last): ${s.historyRewrites}. Final fixture suite green: ${s.finalTestsOk}/${s.runs}.`,
      "",
    );
  }
  if (input.notes.length > 0) lines.push("## Notes", "", ...input.notes.map((n) => `- ${n}`), "");

  return lines.join("\n");
};
