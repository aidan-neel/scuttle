import { estimateCostUsd } from "../../apps/server/src/services/usage/pricing.ts";
import { asRecord, getNumber, getString, isRecord, type JsonRecord, records } from "../e2e/json.ts";
import { cacheHitRate } from "./codingBenchModel.ts";
import type { RequestUsage } from "./harnessCompareCapture.ts";

export const HARD_TASKS = [
  "ledger-outbox",
  "reactive-build-dag",
  "capability-gateway",
  "mux-frame-codec",
  "lease-cron-queue",
  "mini-sql-planner",
] as const;
export type HardTask = (typeof HARD_TASKS)[number];

export const isHardTask = (value: string): value is HardTask =>
  HARD_TASKS.some((task) => task === value);

export const HARD_ARMS = ["raw-opus", "scuttle-stack"] as const;
export type HardArm = (typeof HARD_ARMS)[number];

export const isHardArm = (value: string): value is HardArm =>
  HARD_ARMS.some((arm) => arm === value);

export const LEAD_MODEL = "claude-opus-5-5";
export const WORKHORSE_MODEL = "claude-sonnet-5-5";
export const FAST_MODEL = "claude-haiku-5-5";

const claude = (model: string) => ({ providerId: "claude", providerKind: "claude", model });

/** Global ModelTierService config for the Scuttle arm: Claude only, never above Opus. */
export const SCUTTLE_MODEL_TIERS = {
  nano: claude(FAST_MODEL),
  small: claude(WORKHORSE_MODEL),
  medium: claude(WORKHORSE_MODEL),
  large: claude(LEAD_MODEL),
  xlarge: claude(LEAD_MODEL),
  max: claude(LEAD_MODEL),
  design: claude(LEAD_MODEL),
} as const;

/** The Bot Lead's own stack, matching the tiers so no role falls back to another provider. */
export const SCUTTLE_MODEL_STACK = {
  ...SCUTTLE_MODEL_TIERS,
  agent: claude(LEAD_MODEL),
  workhorse: claude(WORKHORSE_MODEL),
  review: claude(LEAD_MODEL),
  fast: claude(FAST_MODEL),
} as const;

const ALLOWED_MODELS = new Set([LEAD_MODEL, WORKHORSE_MODEL, FAST_MODEL]);

/** Every slot is a Claude selection on Opus 5.5, Sonnet 5.5 or Haiku 5.5. */
export const isClaudeOnlyStack = (stack: Readonly<Record<string, unknown>>): boolean =>
  Object.values(stack).every(
    (slot) =>
      isRecord(slot) &&
      slot.providerId === "claude" &&
      slot.providerKind === "claude" &&
      typeof slot.model === "string" &&
      ALLOWED_MODELS.has(slot.model),
  );

export interface ScheduledRun {
  readonly task: HardTask;
  readonly arm: HardArm;
  readonly repeat: number;
  readonly position: 1 | 2;
}

/** One run at a time. Arms alternate who goes first per task, and the pattern flips per repeat. */
export const interleavedSchedule = (
  tasks: ReadonlyArray<HardTask>,
  repeats: number,
): ReadonlyArray<ScheduledRun> =>
  Array.from({ length: repeats }, (_, repeat) =>
    tasks.flatMap((task, index) => {
      const order: ReadonlyArray<HardArm> =
        (index + repeat) % 2 === 0 ? ["raw-opus", "scuttle-stack"] : ["scuttle-stack", "raw-opus"];
      return order.map((arm, i) => ({ task, arm, repeat, position: i === 0 ? 1 : 2 }) as const);
    }),
  ).flat();

export const runKey = (run: Pick<ScheduledRun, "task" | "arm" | "repeat">) =>
  `${run.task}__${run.arm}__r${run.repeat}`;

export interface JunitCase {
  readonly name: string;
  readonly status: "passed" | "failed" | "skipped";
}

const decodeXml = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** Reads `bun test --reporter=junit` output into one entry per test case. */
export const parseJunit = (xml: string): ReadonlyArray<JunitCase> =>
  [...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map((match) => {
    const name = decodeXml(/\bname="([^"]*)"/.exec(match[1] ?? "")?.[1] ?? "");
    const body = match[2] ?? "";
    const status = /<(failure|error)\b/.test(body)
      ? "failed"
      : /<skipped\b/.test(body)
        ? "skipped"
        : "passed";
    return { name, status };
  });

export interface FileGrade {
  readonly file: string;
  /** Test count from the reference run; a file that crashes or hangs still owes this many. */
  readonly expected: number;
  readonly passed: number;
  readonly timedOut: boolean;
  readonly error: string | null;
}

export interface HiddenGrade {
  readonly files: ReadonlyArray<FileGrade>;
  readonly passed: number;
  readonly total: number;
  readonly strictPass: boolean;
}

export const fileGrade = (
  file: string,
  expected: number,
  cases: ReadonlyArray<JunitCase> | null,
  outcome: { readonly timedOut: boolean; readonly error: string | null },
): FileGrade => ({
  file,
  expected,
  passed: Math.min(expected, (cases ?? []).filter((c) => c.status === "passed").length),
  timedOut: outcome.timedOut,
  error: outcome.timedOut ? "timed out" : cases === null ? (outcome.error ?? "no report") : null,
});

export const hiddenGrade = (files: ReadonlyArray<FileGrade>): HiddenGrade => {
  const passed = files.reduce((sum, f) => sum + f.passed, 0);
  const total = files.reduce((sum, f) => sum + f.expected, 0);
  return { files, passed, total, strictPass: total > 0 && passed === total };
};

export const MODEL_FAMILIES = ["opus", "sonnet", "haiku", "other"] as const;
export type ModelFamily = (typeof MODEL_FAMILIES)[number];

export const modelFamily = (model: string): ModelFamily =>
  /opus/i.test(model)
    ? "opus"
    : /sonnet/i.test(model)
      ? "sonnet"
      : /haiku/i.test(model)
        ? "haiku"
        : "other";

export interface ModelUsage {
  readonly requests: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly cacheHitRate: number;
  readonly costUsd: number;
}

const EMPTY_USAGE: ModelUsage = {
  requests: 0,
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  cacheHitRate: 0,
  costUsd: 0,
};

export const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => {
  const tokens = {
    inputTokens: a.inputTokens + b.inputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheCreationTokens: a.cacheCreationTokens + b.cacheCreationTokens,
  };
  return {
    ...tokens,
    requests: a.requests + b.requests,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheHitRate: cacheHitRate(tokens),
    costUsd: a.costUsd + b.costUsd,
  };
};

const usageOf = (model: string, usage: RequestUsage): ModelUsage => ({
  requests: 1,
  ...usage,
  cacheHitRate: cacheHitRate(usage),
  costUsd: estimateCostUsd(model, {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheCreationTokens,
  }),
});

export type UsageByModel = Readonly<Record<ModelFamily, ModelUsage>>;

export const emptyUsageByModel = (): UsageByModel => ({
  opus: EMPTY_USAGE,
  sonnet: EMPTY_USAGE,
  haiku: EMPTY_USAGE,
  other: EMPTY_USAGE,
});

/** List-price tokens, cache and cost per model family, from the proxy's metered requests. */
export const usageByModel = (
  requests: ReadonlyArray<{ readonly model: string; readonly usage: RequestUsage | null }>,
): UsageByModel => {
  const out: Record<ModelFamily, ModelUsage> = { ...emptyUsageByModel() };
  for (const request of requests) {
    if (request.usage === null) continue;
    const family = modelFamily(request.model);
    out[family] = addUsage(out[family], usageOf(request.model, request.usage));
  }
  return out;
};

export const totalUsage = (byModel: UsageByModel): ModelUsage =>
  MODEL_FAMILIES.reduce((acc, family) => addUsage(acc, byModel[family]), EMPTY_USAGE);

const SKILL_PATH = /skills\/([a-z0-9][\w-]*)\/SKILL\.md\b/i;

/** A skill named in a path or shell command: a `skills/<name>/SKILL.md` read. */
const skillInText = (text: string): string | null => SKILL_PATH.exec(text)?.[1] ?? null;

/** Skill names from Claude tool calls: the Skill tool, or a read of a SKILL.md by file or shell. */
export const skillFromToolUse = (name: string, input: unknown): string | null => {
  const args = isRecord(input) ? input : {};
  if (name === "Skill") return typeof args.skill === "string" ? args.skill : "unknown";
  if (name === "Read" && typeof args.file_path === "string") return skillInText(args.file_path);
  if (name === "Bash" && typeof args.command === "string") return skillInText(args.command);
  return null;
};

/** Skill names from Scuttle thread activities, whose labels come from `providers/toolLabel.ts`. */
export const skillFromActivity = (label: string, detail: string | undefined): string | null => {
  if (label === "Ran Skill") return detail?.trim().split(/\s+/)[0] ?? "unknown";
  const read = /^Read ([^/\s]+)\/SKILL\.md$/.exec(label)?.[1];
  return read ?? (detail === undefined ? null : skillInText(detail));
};

export const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(["Task", "Agent"]);

/** A native Claude subagent call in a Scuttle thread: `Ran Agent` or `Ran Task`. */
export const isSubagentActivity = (label: string): boolean =>
  label.startsWith("Ran ") && SUBAGENT_TOOLS.has(label.slice(4));

export interface HardTelemetry {
  readonly wallClockMs: number;
  readonly timedOut: boolean;
  readonly exitError: string | null;
  readonly apiCalls: number;
  readonly unmeteredRequests: number;
  readonly toolCalls: number;
  readonly subagents: number;
  readonly skillsUsed: ReadonlyArray<string>;
  readonly contextOverflows: number;
  /** What the harness itself reported as the session cost, for a cross-check. */
  readonly reportedCostUsd: number | null;
  readonly byModel: UsageByModel;
  readonly total: ModelUsage;
}

export interface HardTaskResult {
  readonly task: HardTask;
  readonly arm: HardArm;
  readonly repeat: number;
  readonly position: 1 | 2;
  readonly leadModel: string;
  readonly startedAt: string;
  readonly sandboxFiles: ReadonlyArray<string>;
  readonly grade: HiddenGrade;
  readonly telemetry: HardTelemetry;
  readonly reply: string;
}

const parseUsage = (raw: unknown, label: string): ModelUsage => {
  const r = asRecord(raw, label);
  const n = (key: string) => getNumber(r, key, label);
  return {
    requests: n("requests"),
    inputTokens: n("inputTokens"),
    cacheReadTokens: n("cacheReadTokens"),
    cacheCreationTokens: n("cacheCreationTokens"),
    outputTokens: n("outputTokens"),
    cacheHitRate: n("cacheHitRate"),
    costUsd: n("costUsd"),
  };
};

export const parseTelemetry = (raw: unknown): HardTelemetry => {
  const t = asRecord(raw, "telemetry");
  const n = (key: string) => getNumber(t, key, "telemetry");
  const byModel = asRecord(t.byModel, "telemetry.byModel");
  return {
    wallClockMs: n("wallClockMs"),
    timedOut: t.timedOut === true,
    exitError: typeof t.exitError === "string" ? t.exitError : null,
    apiCalls: n("apiCalls"),
    unmeteredRequests: n("unmeteredRequests"),
    toolCalls: n("toolCalls"),
    subagents: n("subagents"),
    skillsUsed: Array.isArray(t.skillsUsed)
      ? t.skillsUsed.filter((s) => typeof s === "string")
      : [],
    contextOverflows: n("contextOverflows"),
    reportedCostUsd: typeof t.reportedCostUsd === "number" ? t.reportedCostUsd : null,
    byModel: {
      opus: parseUsage(byModel.opus, "byModel.opus"),
      sonnet: parseUsage(byModel.sonnet, "byModel.sonnet"),
      haiku: parseUsage(byModel.haiku, "byModel.haiku"),
      other: parseUsage(byModel.other, "byModel.other"),
    },
    total: parseUsage(t.total, "telemetry.total"),
  };
};

const parseGrade = (raw: unknown): HiddenGrade =>
  hiddenGrade(
    records(asRecord(raw, "grade").files, "grade.files").map((f: JsonRecord) => ({
      file: getString(f, "file", "grade file"),
      expected: getNumber(f, "expected", "grade file"),
      passed: getNumber(f, "passed", "grade file"),
      timedOut: f.timedOut === true,
      error: typeof f.error === "string" ? f.error : null,
    })),
  );

/** Decodes a checkpoint written by `hardCodingBench.ts`, so a resumed run reports finished tasks. */
export const parseHardTaskResult = (raw: unknown): HardTaskResult => {
  const record = asRecord(raw, "task result");
  const task = getString(record, "task", "task result");
  const arm = getString(record, "arm", "task result");
  if (!isHardTask(task)) throw new Error(`task result: unknown task "${task}"`);
  if (!isHardArm(arm)) throw new Error(`task result: unknown arm "${arm}"`);
  return {
    task,
    arm,
    repeat: getNumber(record, "repeat", "task result"),
    position: getNumber(record, "position", "task result") === 1 ? 1 : 2,
    leadModel: getString(record, "leadModel", "task result"),
    startedAt: getString(record, "startedAt", "task result"),
    sandboxFiles: Array.isArray(record.sandboxFiles)
      ? record.sandboxFiles.filter((s) => typeof s === "string")
      : [],
    grade: parseGrade(record.grade),
    telemetry: parseTelemetry(record.telemetry),
    reply: typeof record.reply === "string" ? record.reply : "",
  };
};
