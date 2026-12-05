import * as NodePath from "node:path";

const RUNS = Number(process.env.MOTION_RUNS ?? "3");
const KINDS = ["jumps", "scrolls", "adds", "removes"] as const;

interface MotionRun {
  readonly frames: number;
  readonly jumps: ReadonlyArray<string>;
  readonly scrolls: ReadonlyArray<string>;
  readonly adds: ReadonlyArray<string>;
  readonly removes: ReadonlyArray<string>;
}

const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const runOnce = async (): Promise<MotionRun | null> => {
  const proc = Bun.spawn(
    ["bun", NodePath.join(import.meta.dir, "run.ts"), "--scenarios", "--only", "68"],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    },
  );
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  const reportPath = /report: (\S+)/.exec(out)?.[1];
  if (reportPath === undefined) {
    console.error(out.slice(-2_000));
    return null;
  }
  const report: unknown = await Bun.file(reportPath).json();
  const entry = Array.isArray(report) ? report.find((r) => r?.id === 68) : undefined;
  const notes: ReadonlyArray<string> = Array.isArray(entry?.notes) ? entry.notes : [];
  const line = notes.find((note) => note.startsWith("MOTION "));
  if (line === undefined) {
    console.error(
      `run failed: ${entry?.status ?? "no entry"} ${JSON.stringify(entry?.error ?? "")}`,
    );
    return null;
  }
  return JSON.parse(line.slice("MOTION ".length));
};

const runs: Array<MotionRun> = [];
let errors = 0;
while (runs.length < RUNS && errors <= RUNS) {
  const run = await runOnce();
  if (run === null) errors += 1;
  else runs.push(run);
}

for (const [i, run] of runs.entries()) {
  console.log(
    `run ${i + 1}: frames=${run.frames} ${KINDS.map((k) => `${k}=${run[k].length}`).join(" ")}`,
  );
  for (const kind of KINDS) for (const item of run[kind]) console.log(`  ${kind}: ${item}`);
}
const medians = Object.fromEntries(KINDS.map((k) => [k, median(runs.map((r) => r[k].length))]));
const total = KINDS.reduce((sum, k) => sum + (medians[k] ?? 0), 0);
console.log(
  `MEDIAN jank=${total} ${KINDS.map((k) => `${k}=${medians[k]}`).join(" ")} runs=${runs.length} errors=${errors}`,
);
