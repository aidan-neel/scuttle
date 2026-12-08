import * as NodePath from "node:path";
import { HARD_TASKS, type HardTask, isHardTask } from "./hardCodingBenchModel.ts";

export interface BenchArgs {
  readonly validate?: boolean | undefined;
  readonly only?: string | undefined;
  readonly repeats?: string | undefined;
  readonly "timeout-sec"?: string | undefined;
  readonly "grade-timeout-sec"?: string | undefined;
  readonly run?: string | undefined;
  readonly out?: string | undefined;
  readonly "report-only"?: boolean | undefined;
}

export interface BenchConfig {
  readonly tasks: ReadonlyArray<HardTask>;
  readonly repeats: number;
  readonly timeoutMs: number;
  readonly gradeTimeoutMs: number;
  readonly run: string;
  readonly outDir: string;
  readonly validate: boolean;
  readonly reportOnly: boolean;
}

const positiveInt = (raw: string, flag: string, min: number) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min)
    throw new Error(`${flag} must be an integer >= ${min}, got "${raw}".`);
  return n;
};

/** Turns CLI flags into a checked config. Pure, so the defaults and limits are unit-tested. */
export const parseBenchArgs = (
  args: BenchArgs,
  env: { readonly now: Date; readonly defaultRoot: string },
): BenchConfig => {
  const tasks = args.only ? args.only.split(",").map((s) => s.trim()) : [...HARD_TASKS];
  const unknown = tasks.filter((task) => !isHardTask(task));
  if (unknown.length > 0)
    throw new Error(
      `Unknown task(s) ${unknown.join(", ")}. Choose from: ${HARD_TASKS.join(", ")}.`,
    );
  const run = args.run ?? env.now.toISOString().slice(0, 19).replaceAll(":", "-");
  if (!/^\w[\w.-]*$/.test(run))
    throw new Error(`--run must be a plain name (letters, digits, . _ -), got "${run}".`);
  return {
    tasks: HARD_TASKS.filter((task) => tasks.includes(task)),
    repeats: positiveInt(args.repeats ?? "1", "--repeats", 1),
    timeoutMs: positiveInt(args["timeout-sec"] ?? "600", "--timeout-sec", 30) * 1000,
    gradeTimeoutMs:
      positiveInt(args["grade-timeout-sec"] ?? "120", "--grade-timeout-sec", 5) * 1000,
    run,
    outDir: NodePath.resolve(args.out ?? NodePath.join(env.defaultRoot, run)),
    validate: args.validate === true,
    reportOnly: args["report-only"] === true,
  };
};
