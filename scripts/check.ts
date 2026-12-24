import * as NodePath from "node:path";

const REPO_ROOT = NodePath.join(import.meta.dirname, "..");

const STATIC_CHECKS = [
  "fmt:check",
  "lint",
  "check:file-length",
  "check:test-layout",
  "check:tauri-safety",
  "typecheck",
] as const;

export interface CheckArgs {
  readonly fast: boolean;
  readonly withBuilds: boolean;
  readonly skipRust: boolean;
  readonly skipTests: boolean;
}

export interface CheckStep {
  readonly name: string;
  readonly command: ReadonlyArray<string>;
  readonly after: string | null;
}

const FLAGS = {
  "--fast": "fast",
  "--with-builds": "withBuilds",
  "--skip-rust": "skipRust",
  "--skip-tests": "skipTests",
} as const satisfies Record<string, keyof CheckArgs>;

const isFlag = (arg: string): arg is keyof typeof FLAGS => Object.hasOwn(FLAGS, arg);

export const parseCheckArgs = (argv: ReadonlyArray<string>): CheckArgs => {
  const args = { fast: false, withBuilds: false, skipRust: false, skipTests: false };

  for (const arg of argv) {
    if (!isFlag(arg)) {
      throw new Error(`Unknown argument "${arg}". Supported: ${Object.keys(FLAGS).join(", ")}.`);
    }

    args[FLAGS[arg]] = true;
  }

  return args;
};

const script = (name: string, after: string | null = null): CheckStep => ({
  name,
  command: ["bun", "run", name],
  after,
});

// The nine tsc processes peak near 4 GB together. Starting the test workers or the Vite builds on
// top of them got tsc OOM-killed on a busy host, and typecheck takes only a few seconds.
const buildSteps = (): ReadonlyArray<CheckStep> => [
  script("build", "typecheck"),
  script("build:site", "typecheck"),
  {
    name: "cli:build",
    command: ["bun", "run", "apps/cli/scripts/build.ts", "--web-dist", "apps/web/dist"],
    after: "build",
  },
];

export const buildPlan = (args: CheckArgs, useWsl = false): ReadonlyArray<CheckStep> => {
  const steps: CheckStep[] = STATIC_CHECKS.map((name) => script(name));

  if (args.fast) return args.withBuilds ? [...steps, ...buildSteps()] : steps;

  if (!args.skipRust) steps.push(script("rust:check"));

  steps.push(...buildSteps());

  if (!args.skipTests) {
    const test = script("test", "typecheck");
    steps.push(useWsl ? { ...test, command: ["bun", "scripts/test-wsl.ts"] } : test);
  }

  return steps;
};

interface Outcome {
  readonly name: string;
  readonly code: number;
  readonly seconds: number;
  readonly output: string;
}

const runStep = async (step: CheckStep): Promise<Outcome> => {
  const started = performance.now();
  const proc = Bun.spawn([...step.command], {
    cwd: REPO_ROOT,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  const seconds = (performance.now() - started) / 1000;

  console.log(`${code === 0 ? "✓" : "✗"} ${step.name} (${seconds.toFixed(1)}s)`);

  return { name: step.name, code, seconds, output: `${stdout}${stderr}` };
};

const runPlan = (plan: ReadonlyArray<CheckStep>) => {
  const running = new Map<string, Promise<Outcome>>();

  for (const step of plan) {
    const dependency = step.after === null ? undefined : running.get(step.after);
    running.set(step.name, dependency ? dependency.then(() => runStep(step)) : runStep(step));
  }

  return Promise.all(running.values());
};

export const warningLines = (output: string): ReadonlyArray<string> =>
  output.split(/\r?\n/).filter((line) => line.startsWith("warning: "));

const report = (
  plan: ReadonlyArray<CheckStep>,
  outcomes: ReadonlyArray<Outcome>,
  total: string,
) => {
  const failures = outcomes.filter((outcome) => outcome.code !== 0);

  for (const failure of failures) {
    console.error(
      `\n━━ ${failure.name} failed (exit ${failure.code}) ━━\n${failure.output.trimEnd()}`,
    );
  }

  for (const outcome of outcomes.filter(({ code }) => code === 0)) {
    for (const line of warningLines(outcome.output)) console.warn(line);
  }

  const width = Math.max(...plan.map((step) => step.name.length));
  console.log(`\n${"Check".padEnd(width + 2)} ${"Status".padEnd(7)} Time`);

  for (const outcome of outcomes) {
    const status = outcome.code === 0 ? "pass" : "FAIL";
    console.log(outcome.name.padEnd(width + 2), status.padEnd(7), `${outcome.seconds.toFixed(1)}s`);
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} of ${plan.length} checks failed in ${total}s.`);

    return 1;
  }

  console.log(`\nAll ${plan.length} checks passed in ${total}s.`);

  return 0;
};

const hasWslTools = () =>
  process.platform === "win32" &&
  process.env.SCUTTLE_NATIVE_TESTS !== "1" &&
  Bun.which("wsl.exe") !== null &&
  Bun.which("tar.exe") !== null &&
  Bun.spawnSync(["wsl.exe", "--exec", "bash", "scripts/test-wsl.sh", "--probe"], {
    stdout: "ignore",
    stderr: "ignore",
  }).exitCode === 0;

const main = async () => {
  const args = parseCheckArgs(process.argv.slice(2));
  const useWsl = !args.fast && !args.skipTests && hasWslTools();
  const plan = buildPlan(args, useWsl);
  if (useWsl) {
    console.log(
      "Running the unit suite in WSL for Unix process, symlink and shell fixtures. Other checks run on Windows.",
    );
  }
  const deferred = plan.filter((step) => step.after !== null).map((step) => step.name);
  const started = performance.now();
  const note = deferred.length > 0 ? ` (${deferred.join(", ")} wait on dependencies)` : "";

  console.log(`Running ${plan.length} checks in parallel${note}...`);

  const outcomes = await runPlan(plan);

  return report(plan, outcomes, ((performance.now() - started) / 1000).toFixed(1));
};

if (import.meta.main) {
  try {
    process.exit(await main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }
}
