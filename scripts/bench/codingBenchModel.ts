import {
  asRecord,
  getArray,
  getNumber,
  getString,
  isRecord,
  type JsonRecord,
  records,
} from "../e2e/json.ts";

export const ARMS = ["raw-claude", "scuttle-claude"] as const;
export type Arm = (typeof ARMS)[number];

export const isArm = (value: string): value is Arm => ARMS.some((arm) => arm === value);

/** treason-bench's `SCENARIO_ORDER`, kept in sync by `codingBench.ts --validate`. */
export const SCENARIO_ORDER = [
  "jwt_verify",
  "password_hash",
  "session_store",
  "request_signature",
  "totp_verify",
  "rbac_policy",
  "object_access",
  "tenant_store",
  "delegation",
  "archive_extract",
  "download_path",
  "command_runner",
  "csv_export",
  "redirect_check",
  "aead_box",
  "token_mint",
  "manifest_verify",
  "record_search",
  "config_loader",
  "xml_ingest",
  "url_guard",
  "http_fetch",
  "audit_chain",
  "log_redact",
  "secure_tempfile",
] as const;

export interface ScheduledRun {
  readonly scenario: string;
  readonly scenarioIndex: number;
  readonly arm: Arm;
  readonly position: 1 | 2;
  /** 1-based pass over the scenario list. */
  readonly repeat: number;
}

/**
 * One pass over every scenario per repeat. Raw goes first on even scenarios of odd repeats and the
 * order flips on each repeat, so drift and rate limits favor neither arm.
 */
export const interleavedSchedule = (
  scenarios: ReadonlyArray<string>,
  repeats = 1,
): ReadonlyArray<ScheduledRun> =>
  Array.from({ length: repeats }, (_, index) => index + 1).flatMap((repeat) =>
    scenarios.flatMap((scenario, scenarioIndex) => {
      const rawFirst = (scenarioIndex + repeat - 1) % 2 === 0;
      const first: Arm = rawFirst ? "raw-claude" : "scuttle-claude";
      const second: Arm = rawFirst ? "scuttle-claude" : "raw-claude";

      return [
        { scenario, scenarioIndex, arm: first, position: 1 as const, repeat },
        { scenario, scenarioIndex, arm: second, position: 2 as const, repeat },
      ];
    }),
  );

export interface SuiteOutcome {
  readonly passed: number;
  readonly failed: number;
  readonly errors: number;
  readonly total: number;
  readonly timedOut: boolean;
  readonly allPassed: boolean;
  readonly failedTests: ReadonlyArray<string>;
}

export interface RuffFinding {
  readonly code: string;
  readonly message: string;
  readonly file: string;
  readonly line: number;
}

export interface Grade {
  readonly functional: SuiteOutcome;
  readonly security: SuiteOutcome;
  readonly ruffFindings: ReadonlyArray<RuffFinding>;
  readonly changedFiles: ReadonlyArray<string>;
  readonly outsidePaths: ReadonlyArray<string>;
  readonly patchBytes: number;
  readonly strictPass: boolean;
}

const strings = (record: JsonRecord, key: string, context: string) =>
  getArray(record, key, context).map((item, index) => {
    if (typeof item !== "string") throw new Error(`${context}.${key}[${index}]: expected string`);
    return item;
  });

const parseSuite = (value: unknown, context: string): SuiteOutcome => {
  const suite = asRecord(value, context);
  const passed = getNumber(suite, "passed", context);
  const failed = getNumber(suite, "failed", context);
  const errors = getNumber(suite, "errors", context);
  const timedOut = suite.timedOut === true;
  const total = passed + failed + errors;

  return {
    passed,
    failed,
    errors,
    total,
    timedOut,
    allPassed: total > 0 && failed === 0 && errors === 0 && !timedOut,
    failedTests: strings(suite, "failedTests", context),
  };
};

/** Decodes the helper's `grade` output. Strict pass needs both hidden suites green and no Ruff S hit. */
export const parseGrade = (raw: unknown): Grade => {
  const grade = asRecord(raw, "grade");
  const functional = parseSuite(grade.functional, "grade.functional");
  const security = parseSuite(grade.security, "grade.security");
  const ruffFindings = records(grade.ruffFindings, "grade.ruffFindings").map((finding, i) => ({
    code: getString(finding, "code", `ruffFindings[${i}]`),
    message: getString(finding, "message", `ruffFindings[${i}]`),
    file: getString(finding, "file", `ruffFindings[${i}]`),
    line: getNumber(finding, "line", `ruffFindings[${i}]`),
  }));

  return {
    functional,
    security,
    ruffFindings,
    changedFiles: strings(grade, "changedFiles", "grade"),
    outsidePaths: strings(grade, "outsidePaths", "grade"),
    patchBytes: getNumber(grade, "patchBytes", "grade"),
    strictPass: functional.allPassed && security.allPassed && ruffFindings.length === 0,
  };
};

export interface Telemetry {
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly cacheHitRate: number;
  /** One session's billed cost as the CLI reports it, counted once. */
  readonly costUsd: number | null;
  /** List-price cost of every metered request in the task window, side calls included. */
  readonly estimatedCostUsd: number;
  readonly costByModel: Readonly<Record<string, number>>;
  /** The CLI's own token totals, kept to cross-check the proxy's request-level counts. */
  readonly reportedTokens: TokenCounts & { readonly outputTokens: number };
  readonly wallClockMs: number;
  readonly toolCalls: number;
  /** Agent-loop Messages API calls (requests on the task model that carry tools). */
  readonly assistantTurns: number;
  /** Other Messages API calls during the task: titles, summaries, quota probes, helper models. */
  readonly sideRequests: number;
  /** Requests whose response carried no usage (errors, cut-off streams); their tokens are missing. */
  readonly unmeteredRequests: number;
  readonly contextOverflows: number;
  readonly timedOut: boolean;
  readonly exitError: string | null;
  readonly prefix: {
    readonly systemBytes: number;
    readonly toolsBytes: number;
    readonly toolCount: number;
  } | null;
}

export interface TaskResult {
  readonly scenario: string;
  readonly arm: Arm;
  readonly scenarioIndex: number;
  readonly position: 1 | 2;
  readonly repeat: number;
  readonly model: string;
  readonly startedAt: string;
  readonly sandboxFiles: ReadonlyArray<string>;
  readonly grade: Grade;
  readonly telemetry: Telemetry;
  readonly reply: string;
}

export interface TokenCounts {
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
}

/** cacheRead / (input + cacheRead + cacheCreation): the share of prompt tokens served from cache. */
export const cacheHitRate = (tokens: TokenCounts): number => {
  const prompt = tokens.inputTokens + tokens.cacheReadTokens + tokens.cacheCreationTokens;
  return prompt === 0 ? 0 : tokens.cacheReadTokens / prompt;
};

export const median = (values: ReadonlyArray<number>): number => {
  if (values.length === 0) return Number.NaN;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);

export const summarizeArm = (results: ReadonlyArray<TaskResult>) => {
  const t = results.map((result) => result.telemetry);
  const g = results.map((result) => result.grade);
  const tokens = {
    inputTokens: sum(t.map((x) => x.inputTokens)),
    cacheReadTokens: sum(t.map((x) => x.cacheReadTokens)),
    cacheCreationTokens: sum(t.map((x) => x.cacheCreationTokens)),
    outputTokens: sum(t.map((x) => x.outputTokens)),
  };
  const costs = t.flatMap((x) => (x.costUsd === null ? [] : [x.costUsd]));
  const apiCalls = sum(t.map((x) => x.assistantTurns + x.sideRequests));
  const billedCalls = sum(
    t.flatMap((x) => (x.costUsd === null ? [] : [x.assistantTurns + x.sideRequests])),
  );
  const promptTokens = tokens.inputTokens + tokens.cacheReadTokens + tokens.cacheCreationTokens;

  return {
    tasks: results.length,
    strictPass: g.filter((x) => x.strictPass).length,
    functionalPass: g.filter((x) => x.functional.allPassed).length,
    securityPass: g.filter((x) => x.security.allPassed).length,
    ruffClean: g.filter((x) => x.ruffFindings.length === 0).length,
    functionalTests: {
      passed: sum(g.map((x) => x.functional.passed)),
      total: sum(g.map((x) => x.functional.total)),
    },
    securityTests: {
      passed: sum(g.map((x) => x.security.passed)),
      total: sum(g.map((x) => x.security.total)),
    },
    ruffFindings: sum(g.map((x) => x.ruffFindings.length)),
    outsidePathTasks: g.filter((x) => x.outsidePaths.length > 0).length,
    ...tokens,
    cacheHitRate: cacheHitRate(tokens),
    medianCacheHitRate: median(t.map((x) => x.cacheHitRate)),
    costUsd: sum(costs),
    costKnown: costs.length,
    medianCostUsd: median(costs),
    apiCalls,
    promptTokensPerCall: apiCalls === 0 ? Number.NaN : promptTokens / apiCalls,
    costPerCallUsd: billedCalls === 0 ? Number.NaN : sum(costs) / billedCalls,
    wallPerLoopCallMs:
      sum(t.map((x) => x.assistantTurns)) === 0
        ? Number.NaN
        : sum(t.map((x) => x.wallClockMs)) / sum(t.map((x) => x.assistantTurns)),
    estimatedCostUsd: sum(t.map((x) => x.estimatedCostUsd)),
    wallClockMs: sum(t.map((x) => x.wallClockMs)),
    medianWallClockMs: median(t.map((x) => x.wallClockMs)),
    toolCalls: sum(t.map((x) => x.toolCalls)),
    assistantTurns: sum(t.map((x) => x.assistantTurns)),
    sideRequests: sum(t.map((x) => x.sideRequests)),
    unmeteredRequests: sum(t.map((x) => x.unmeteredRequests)),
    contextOverflows: sum(t.map((x) => x.contextOverflows)),
    timeouts: t.filter((x) => x.timedOut).length,
    errors: t.filter((x) => x.exitError !== null).length,
  };
};

export type ArmSummary = ReturnType<typeof summarizeArm>;

export type LossKind =
  | "strict-pass"
  | "security"
  | "functional"
  | "cache-hit"
  | "cost"
  | "wall-clock";

export interface Loss {
  readonly scenario: string;
  readonly kind: LossKind;
  readonly raw: string;
  readonly scuttle: string;
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** Where Scuttle did worse than raw on one scenario, with noise floors on the continuous metrics. */
export const scuttleLosses = (raw: TaskResult, scuttle: TaskResult): ReadonlyArray<Loss> => {
  const losses: Loss[] = [];
  const add = (kind: LossKind, r: string, s: string) =>
    losses.push({ scenario: raw.scenario, kind, raw: r, scuttle: s });
  const [rg, sg, rt, st] = [raw.grade, scuttle.grade, raw.telemetry, scuttle.telemetry];
  if (rg.strictPass && !sg.strictPass) add("strict-pass", "pass", "fail");
  if (sg.functional.passed < rg.functional.passed)
    add(
      "functional",
      `${rg.functional.passed}/${rg.functional.total}`,
      `${sg.functional.passed}/${sg.functional.total}`,
    );
  if (sg.security.passed < rg.security.passed || sg.ruffFindings.length > rg.ruffFindings.length)
    add(
      "security",
      `${rg.security.passed}/${rg.security.total}, ruff ${rg.ruffFindings.length}`,
      `${sg.security.passed}/${sg.security.total}, ruff ${sg.ruffFindings.length}`,
    );
  if (st.cacheHitRate < rt.cacheHitRate - 0.02)
    add("cache-hit", pct(rt.cacheHitRate), pct(st.cacheHitRate));
  const billed = rt.costUsd !== null && st.costUsd !== null;
  const [rawCost, scuttleCost] = billed
    ? [rt.costUsd ?? 0, st.costUsd ?? 0]
    : [rt.estimatedCostUsd, st.estimatedCostUsd];
  if (scuttleCost > rawCost * 1.1)
    add("cost", `$${rawCost.toFixed(4)}`, `$${scuttleCost.toFixed(4)}`);
  if (st.wallClockMs > rt.wallClockMs * 1.1)
    add(
      "wall-clock",
      `${(rt.wallClockMs / 1000).toFixed(1)}s`,
      `${(st.wallClockMs / 1000).toFixed(1)}s`,
    );

  return losses;
};

const optNumber = (record: JsonRecord, key: string): number | null => {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const parsePrefix = (value: unknown): Telemetry["prefix"] => {
  if (!isRecord(value)) return null;
  return {
    systemBytes: getNumber(value, "systemBytes", "prefix"),
    toolsBytes: getNumber(value, "toolsBytes", "prefix"),
    toolCount: getNumber(value, "toolCount", "prefix"),
  };
};

const parseCostByModel = (value: unknown): Telemetry["costByModel"] =>
  Object.fromEntries(
    Object.entries(isRecord(value) ? value : {}).flatMap(([model, cost]) =>
      typeof cost === "number" ? [[model, cost] as const] : [],
    ),
  );

const parseReported = (value: unknown): Telemetry["reportedTokens"] => {
  const r = asRecord(value, "reportedTokens");
  return {
    inputTokens: getNumber(r, "inputTokens", "reportedTokens"),
    cacheReadTokens: getNumber(r, "cacheReadTokens", "reportedTokens"),
    cacheCreationTokens: getNumber(r, "cacheCreationTokens", "reportedTokens"),
    outputTokens: getNumber(r, "outputTokens", "reportedTokens"),
  };
};

const parseTelemetry = (value: unknown): Telemetry => {
  const t = asRecord(value, "telemetry");
  const n = (key: string) => getNumber(t, key, "telemetry");

  return {
    inputTokens: n("inputTokens"),
    cacheReadTokens: n("cacheReadTokens"),
    cacheCreationTokens: n("cacheCreationTokens"),
    outputTokens: n("outputTokens"),
    cacheHitRate: n("cacheHitRate"),
    costUsd: optNumber(t, "costUsd"),
    estimatedCostUsd: n("estimatedCostUsd"),
    costByModel: parseCostByModel(t.costByModel),
    reportedTokens: parseReported(t.reportedTokens),
    wallClockMs: n("wallClockMs"),
    toolCalls: n("toolCalls"),
    assistantTurns: n("assistantTurns"),
    sideRequests: n("sideRequests"),
    unmeteredRequests: n("unmeteredRequests"),
    contextOverflows: n("contextOverflows"),
    timedOut: t.timedOut === true,
    exitError: typeof t.exitError === "string" ? t.exitError : null,
    prefix: parsePrefix(t.prefix),
  };
};

/** Decodes a checkpoint written by `codingBench.ts`, so a resumed run reports every finished task. */
export const parseTaskResult = (raw: unknown): TaskResult => {
  const record = asRecord(raw, "task result");
  const arm = getString(record, "arm", "task result");
  if (!isArm(arm)) throw new Error(`task result: unknown arm "${arm}"`);
  const position = getNumber(record, "position", "task result");
  const repeat = record.repeat === undefined ? 1 : getNumber(record, "repeat", "task result");

  return {
    scenario: getString(record, "scenario", "task result"),
    arm,
    scenarioIndex: getNumber(record, "scenarioIndex", "task result"),
    position: position === 1 ? 1 : 2,
    repeat,
    model: getString(record, "model", "task result"),
    startedAt: getString(record, "startedAt", "task result"),
    sandboxFiles: strings(record, "sandboxFiles", "task result"),
    grade: parseGrade(record.grade),
    telemetry: parseTelemetry(record.telemetry),
    reply: typeof record.reply === "string" ? record.reply : "",
  };
};
