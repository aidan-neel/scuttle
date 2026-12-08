import * as NodePath from "node:path";
import { asRecord, getNumber, getString, isRecord, type JsonRecord } from "../e2e/json.ts";
import {
  type HardArm,
  type HardTelemetry,
  isHardArm,
  parseTelemetry,
} from "./hardCodingBenchModel.ts";
import { isSliceId, resolveSliceIds, type SliceId } from "./sweBenchProSlice.ts";

export type Language = "python" | "go" | "js" | "ts";
const LANGUAGES: ReadonlyArray<Language> = ["python", "go", "js", "ts"];

const isLanguage = (value: string): value is Language => LANGUAGES.some((l) => l === value);

/** One frozen task, as `--build-slice` writes it to `slice-10.json`. */
export interface SliceTask {
  readonly instanceId: SliceId;
  readonly repo: string;
  readonly language: Language;
  readonly baseCommit: string;
  readonly image: string;
  /** ScaleAI's v2 Harbor task directory: `instruction.md`, `tests/`, `solution/gold_patch.diff`. */
  readonly taskDir: string;
  readonly failToPass: ReadonlyArray<string>;
  readonly passToPass: ReadonlyArray<string>;
  readonly selectedTests: ReadonlyArray<string>;
}

const PY_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", "0": "\0" };

/**
 * Reads a test list as the dataset stores it: a JSON array, or a Python list literal of single- or
 * double-quoted strings (the official verifier uses `ast.literal_eval` for the latter).
 */
export const parseTestList = (raw: unknown): ReadonlyArray<string> => {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== "string") throw new Error(`test list: expected a string, got ${typeof raw}`);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    // Not JSON; read it as a Python literal below.
  }
  const out: string[] = [];
  const text = raw.trim();
  if (!text.startsWith("[") || !text.endsWith("]"))
    throw new Error(`test list: not a list literal: ${text.slice(0, 80)}`);
  let i = 1;
  while (i < text.length - 1) {
    const ch = text[i]!;
    if (ch === " " || ch === "," || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch !== "'" && ch !== '"') throw new Error(`test list: unexpected "${ch}" at ${i}`);
    let value = "";
    i += 1;
    while (i < text.length && text[i] !== ch) {
      if (text[i] === "\\") {
        const next = text[i + 1] ?? "";
        value += PY_ESCAPES[next] ?? next;
        i += 2;
        continue;
      }
      value += text[i];
      i += 1;
    }
    if (i >= text.length) throw new Error("test list: unterminated string");
    out.push(value);
    i += 1;
  }
  return out;
};

const stringList = (record: JsonRecord, key: string, label: string) => {
  const value = record[key];
  if (!Array.isArray(value)) throw new Error(`${label}: "${key}" must be an array`);
  return value.map(String);
};

export const parseSliceTask = (raw: unknown): SliceTask => {
  const r = asRecord(raw, "slice task");
  const instanceId = getString(r, "instanceId", "slice task");
  const language = getString(r, "language", "slice task");
  if (!isSliceId(instanceId)) throw new Error(`slice task: "${instanceId}" is not in the slice`);
  if (!isLanguage(language))
    throw new Error(`slice task ${instanceId}: unknown language "${language}"`);
  return {
    instanceId,
    repo: getString(r, "repo", instanceId),
    language,
    baseCommit: getString(r, "baseCommit", instanceId),
    image: getString(r, "image", instanceId),
    taskDir: getString(r, "taskDir", instanceId),
    failToPass: stringList(r, "failToPass", instanceId),
    passToPass: stringList(r, "passToPass", instanceId),
    selectedTests: stringList(r, "selectedTests", instanceId),
  };
};

/** Decodes `slice-10.json` and requires it to hold exactly the requested ids. */
export const parseSliceManifest = (
  raw: unknown,
  ids: ReadonlyArray<SliceId>,
): ReadonlyArray<SliceTask> => {
  const r = asRecord(raw, "slice manifest");
  if (!Array.isArray(r.tasks)) throw new Error("slice manifest: missing tasks");
  const tasks = r.tasks.map(parseSliceTask);
  const missing = ids.filter((id) => !tasks.some((t) => t.instanceId === id));
  if (missing.length > 0)
    throw new Error(
      `slice manifest lacks ${missing.join(", ")}; rerun with --build-slice to refresh it.`,
    );
  return ids.map((id) => tasks.find((t) => t.instanceId === id)!);
};

export type TestStatus = "PASSED" | "FAILED" | "SKIPPED" | "ERROR";

export interface TestGrade {
  readonly resolved: boolean;
  readonly failToPass: { readonly passed: number; readonly total: number };
  readonly passToPass: { readonly passed: number; readonly total: number };
  /** Required tests that did not pass, capped for the report. */
  readonly missing: ReadonlyArray<string>;
}

/** Test names the official parser reported as PASSED, from its `output.json`. */
export const passedTests = (output: unknown): ReadonlySet<string> => {
  const tests = isRecord(output) && Array.isArray(output.tests) ? output.tests : [];
  return new Set(
    tests.flatMap((t) =>
      isRecord(t) && t.status === "PASSED" && typeof t.name === "string" ? [t.name] : [],
    ),
  );
};

/**
 * The official rule: resolved only when every fail_to_pass and every pass_to_pass test passed.
 * `output` is null when the verifier crashed before its parser wrote anything.
 */
export const gradeTests = (
  task: Pick<SliceTask, "failToPass" | "passToPass">,
  output: unknown,
): TestGrade => {
  const passed = output === null ? new Set<string>() : passedTests(output);
  const count = (names: ReadonlyArray<string>) => ({
    passed: names.filter((n) => passed.has(n)).length,
    total: names.length,
  });
  const failToPass = count(task.failToPass);
  const passToPass = count(task.passToPass);
  const missing = [...task.failToPass, ...task.passToPass].filter((n) => !passed.has(n));
  return {
    resolved: failToPass.total > 0 && missing.length === 0,
    failToPass,
    passToPass,
    missing: missing.slice(0, 20),
  };
};

/** Paths `git diff --numstat` marks as binary (`-\t-\t<path>`); text patches cannot carry them. */
export const binaryPathsFromNumstat = (numstat: string): ReadonlyArray<string> =>
  numstat
    .split("\n")
    .filter((line) => line.startsWith("-\t-\t"))
    .map((line) => line.slice(4));

export interface GraderRun {
  readonly grade: TestGrade;
  /** What the official `test.sh` wrote to `reward.txt`: 1 resolved, 0 not, null missing. */
  readonly reward: number | null;
  readonly patchBytes: number;
  readonly patchApplied: boolean;
  readonly applyLog: string;
  readonly durationMs: number;
  readonly timedOut: boolean;
}

export interface ScheduledProRun {
  readonly task: SliceId;
  readonly arm: HardArm;
  readonly position: 1 | 2;
}

/** One run at a time; the arm that goes first alternates task by task. */
export const interleaveArms = (tasks: ReadonlyArray<SliceId>): ReadonlyArray<ScheduledProRun> =>
  tasks.flatMap((task, index) => {
    const order: ReadonlyArray<HardArm> =
      index % 2 === 0 ? ["raw-opus", "scuttle-stack"] : ["scuttle-stack", "raw-opus"];
    return order.map((arm, i) => ({ task, arm, position: i === 0 ? 1 : 2 }) as const);
  });

export const proRunKey = (run: Pick<ScheduledProRun, "task" | "arm">, short: string) =>
  `${short}__${run.arm}`;

/** Trace lines that fetch from the web or a remote; Go import paths like `github.com/x/y` do not count. */
const WEB_ACCESS =
  /\b(WebFetch|WebSearch)\b|https?:\/\/|git (fetch|pull|clone)\b|\bcurl\b|\bwget\b/;

export const traceStats = (trace: ReadonlyArray<string>) => ({
  containerExecs: trace.filter((line) => line.includes("docker exec")).length,
  webAccess: trace.filter((line) => WEB_ACCESS.test(line)).length,
});

export interface ProRunResult {
  readonly task: SliceId;
  readonly language: Language;
  readonly arm: HardArm;
  readonly position: 1 | 2;
  readonly startedAt: string;
  readonly grader: GraderRun;
  readonly telemetry: HardTelemetry;
  readonly containerExecs: number;
  readonly webAccess: number;
  readonly reply: string;
}

const parseGrader = (raw: unknown): GraderRun => {
  const r = asRecord(raw, "grader");
  const g = asRecord(r.grade, "grader.grade");
  const pair = (key: string) => {
    const p = asRecord(g[key], `grade.${key}`);
    return { passed: getNumber(p, "passed", key), total: getNumber(p, "total", key) };
  };
  return {
    grade: {
      resolved: g.resolved === true,
      failToPass: pair("failToPass"),
      passToPass: pair("passToPass"),
      missing: Array.isArray(g.missing) ? g.missing.map(String) : [],
    },
    reward: typeof r.reward === "number" ? r.reward : null,
    patchBytes: getNumber(r, "patchBytes", "grader"),
    patchApplied: r.patchApplied === true,
    applyLog: typeof r.applyLog === "string" ? r.applyLog : "",
    durationMs: getNumber(r, "durationMs", "grader"),
    timedOut: r.timedOut === true,
  };
};

/** Decodes a checkpoint written by `sweBenchPro.ts`, so a resumed run reports finished tasks. */
export const parseProRunResult = (raw: unknown): ProRunResult => {
  const r = asRecord(raw, "run result");
  const task = getString(r, "task", "run result");
  const arm = getString(r, "arm", "run result");
  const language = getString(r, "language", "run result");
  if (!isSliceId(task)) throw new Error(`run result: "${task}" is not in the slice`);
  if (!isHardArm(arm)) throw new Error(`run result: unknown arm "${arm}"`);
  if (!isLanguage(language)) throw new Error(`run result: unknown language "${language}"`);
  return {
    task,
    language,
    arm,
    position: getNumber(r, "position", "run result") === 1 ? 1 : 2,
    startedAt: getString(r, "startedAt", "run result"),
    grader: parseGrader(r.grader),
    telemetry: parseTelemetry(r.telemetry),
    containerExecs: getNumber(r, "containerExecs", "run result"),
    webAccess: getNumber(r, "webAccess", "run result"),
    reply: typeof r.reply === "string" ? r.reply : "",
  };
};

export interface ProArgs {
  readonly "build-slice"?: boolean | undefined;
  readonly "validate-gold"?: boolean | undefined;
  readonly only?: string | undefined;
  readonly "timeout-sec"?: string | undefined;
  readonly "grade-timeout-sec"?: string | undefined;
  readonly "min-free-gb"?: string | undefined;
  readonly run?: string | undefined;
  readonly root?: string | undefined;
  readonly "report-only"?: boolean | undefined;
}

export interface ProConfig {
  readonly tasks: ReadonlyArray<SliceId>;
  readonly timeoutMs: number;
  readonly gradeTimeoutMs: number;
  readonly minFreeBytes: number;
  readonly run: string;
  readonly root: string;
  readonly outDir: string;
  readonly buildSlice: boolean;
  readonly validateGold: boolean;
  readonly reportOnly: boolean;
}

const positiveInt = (raw: string, flag: string, min: number) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min)
    throw new Error(`${flag} must be an integer >= ${min}, got "${raw}".`);
  return n;
};

/** Turns CLI flags into a checked config. Pure, so defaults and limits are unit-tested. */
export const parseProArgs = (args: ProArgs, defaultRoot: string): ProConfig => {
  const run = args.run ?? "round-1";
  if (!/^\w[\w.-]*$/.test(run))
    throw new Error(`--run must be a plain name (letters, digits, . _ -), got "${run}".`);
  const root = NodePath.resolve(args.root ?? defaultRoot);
  return {
    tasks: resolveSliceIds(args.only),
    timeoutMs: positiveInt(args["timeout-sec"] ?? "900", "--timeout-sec", 30) * 1000,
    gradeTimeoutMs:
      positiveInt(args["grade-timeout-sec"] ?? "1200", "--grade-timeout-sec", 30) * 1000,
    minFreeBytes: positiveInt(args["min-free-gb"] ?? "30", "--min-free-gb", 1) * 1e9,
    run,
    root,
    outDir: NodePath.join(root, run),
    buildSlice: args["build-slice"] === true,
    validateGold: args["validate-gold"] === true,
    reportOnly: args["report-only"] === true,
  };
};

export interface GoldCheck {
  readonly empty: GraderRun;
  readonly gold: GraderRun;
}

/** Empty patch must leave a fail_to_pass test failing; the gold patch must resolve the task. */
export const goldCheckProblems = (check: GoldCheck): ReadonlyArray<string> => {
  const problems: string[] = [];
  const { empty, gold } = check;
  if (empty.grade.resolved || empty.reward === 1) problems.push("empty patch resolved the task");
  if (empty.grade.failToPass.passed >= empty.grade.failToPass.total)
    problems.push("empty patch passed every fail_to_pass test");
  if (!gold.patchApplied) problems.push("gold patch did not apply");
  if (!gold.grade.resolved) problems.push(`gold patch missed ${gold.grade.missing.length} test(s)`);
  if (gold.reward !== 1) problems.push(`official reward for gold patch was ${gold.reward}`);
  if (gold.timedOut || empty.timedOut) problems.push("verifier timed out");
  return problems;
};

/** Problems recorded for a task in `validate-gold.json`; a task never validated has one. */
export const goldProblems = (record: Readonly<Record<string, unknown>>, id: string) => {
  const entry = record[id];
  if (!isRecord(entry) || !Array.isArray(entry.problems)) return ["never validated"];
  return entry.problems.map(String);
};
