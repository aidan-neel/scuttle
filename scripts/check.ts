import * as NodePath from "node:path";

const REPO_ROOT = NodePath.join(import.meta.dirname, "..");

const CHECKS = [
  "fmt:check",
  "lint",
  "check:file-length",
  "check:test-layout",
  "check:tauri-safety",
  "typecheck",
  "test",
  "rust:check",
] as const;

interface Outcome {
  readonly name: string;
  readonly code: number;
  readonly seconds: number;
  readonly output: string;
}

const runCheck = async (name: string): Promise<Outcome> => {
  const started = performance.now();
  const proc = Bun.spawn(["bun", "run", name], {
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
  const outcome = {
    name,
    code,
    seconds: (performance.now() - started) / 1000,
    output: `${stdout}${stderr}`,
  };

  console.log(`${code === 0 ? "✓" : "✗"} ${name} (${outcome.seconds.toFixed(1)}s)`);

  return outcome;
};

const started = performance.now();
console.log(`Running ${CHECKS.length} checks in parallel (test starts after typecheck)...`);

// The nine tsc processes peak near 4 GB together. Starting the test workers on top of them got
// tsc OOM-killed on a busy host, and typecheck takes only a few seconds.
const typecheck = runCheck("typecheck");
const outcomes = await Promise.all(
  CHECKS.map((name) => {
    if (name === "typecheck") return typecheck;
    if (name === "test") return typecheck.then(() => runCheck(name));

    return runCheck(name);
  }),
);
const failures = outcomes.filter((outcome) => outcome.code !== 0);

for (const failure of failures) {
  console.error(
    `\n━━ ${failure.name} failed (exit ${failure.code}) ━━\n${failure.output.trimEnd()}`,
  );
}

const width = Math.max(...CHECKS.map((name) => name.length));
console.log(`\n${"Check".padEnd(width + 2)} ${"Status".padEnd(7)} Time`);
for (const outcome of outcomes) {
  const status = outcome.code === 0 ? "pass" : "FAIL";
  console.log(outcome.name.padEnd(width + 2), status.padEnd(7), `${outcome.seconds.toFixed(1)}s`);
}

const total = ((performance.now() - started) / 1000).toFixed(1);
if (failures.length > 0) {
  console.error(`\n${failures.length} of ${CHECKS.length} checks failed in ${total}s.`);
  process.exit(1);
}

console.log(`\nAll ${CHECKS.length} checks passed in ${total}s.`);
