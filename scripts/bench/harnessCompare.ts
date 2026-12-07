/**
 * Frozen Scuttle vs raw-harness benchmark: the same five turns on the same pinned repo, one side at
 * a time, interleaved across repetitions so drift and rate limits favor no side.
 *
 *   bun run scripts/bench/harnessCompare.ts --round 1 --reps 3 \
 *     --before-root ../scuttle-main --out ~/scratchpad/scuttle/bench-harness
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "../e2e/harness.ts";
import { startAnthropicCapture } from "./harnessCompareCapture.ts";
import { renderMarkdown, type SideRun, summarizeSide } from "./harnessCompareReport.ts";
import {
  type Provider,
  runRawClaude,
  runRawCodex,
  runScuttle,
  serverMainOf,
  type SideContext,
} from "./harnessCompareSides.ts";
import {
  createFixtureRepo,
  FIXTURE_COMMIT,
  FROZEN_TURNS,
  runFixtureTests,
} from "./harnessCompareTask.ts";

const SIDES = [
  "raw-claude",
  "scuttle-before",
  "scuttle-after",
  "raw-codex",
  "scuttle-codex",
] as const;
type Side = (typeof SIDES)[number];

const { values } = parseArgs({
  options: {
    round: { type: "string", default: "1" },
    reps: { type: "string", default: "3" },
    sides: { type: "string", default: "raw-claude,scuttle-before,scuttle-after" },
    model: { type: "string", default: "claude-sonnet-5-5" },
    "codex-model": { type: "string", default: "gpt-6.1-sol" },
    "before-root": { type: "string" },
    out: {
      type: "string",
      default: NodePath.join(NodeOS.homedir(), "scratchpad/scuttle/bench-harness"),
    },
    "timeout-ms": { type: "string", default: String(15 * 60_000) },
  },
});

const isSide = (value: string): value is Side => SIDES.some((side) => side === value);
const sides = values.sides.split(",").map((value) => {
  if (!isSide(value)) throw new Error(`Unknown side "${value}". Use: ${SIDES.join(", ")}.`);
  return value;
});
const reps = Number(values.reps);
if (!Number.isInteger(reps) || reps < 1) throw new Error("--reps must be a positive integer.");
if (sides.includes("scuttle-before") && !values["before-root"]) {
  throw new Error("scuttle-before needs --before-root <checkout of the baseline commit>.");
}

const providerOf = (side: Side): Provider => (side.endsWith("codex") ? "codex" : "claude");
const modelOf = (side: Side) =>
  providerOf(side) === "codex" ? values["codex-model"] : values.model;
const gitHead = (dir: string) =>
  Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: dir }).stdout.toString().trim();

// A user's shell has none of these; inherited from a parent agent they would change effort and mode.
for (const key of Object.keys(process.env)) {
  if (key.startsWith("CLAUDE") || key === "AI_AGENT") delete process.env[key];
}

const log = (line: string) =>
  console.log(`[bench ${new Date().toISOString().slice(11, 19)}] ${line}`);
const outDir = NodePath.resolve(values.out);
const workRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-harness-bench-"));
NodeFS.mkdirSync(outDir, { recursive: true });
const jsonPath = NodePath.join(outDir, `round-${values.round}.json`);
const mdPath = NodePath.join(outDir, `round-${values.round}.md`);
const capture = startAnthropicCapture();
const runs: SideRun[] = [];

const meta = {
  Round: values.round,
  Date: new Date().toISOString(),
  "Claude model": values.model,
  "Codex model": values["codex-model"],
  Repetitions: `${reps} per side, interleaved (${sides.join(" → ")}), strictly one at a time`,
  "Scuttle after": `${gitHead(REPO_ROOT)} (${REPO_ROOT})`,
  "Scuttle before": values["before-root"] ? `${gitHead(values["before-root"])}` : "not run",
  Fixture: `packages/shared slice at ${FIXTURE_COMMIT}, ${FROZEN_TURNS.length} frozen turns`,
  Host: `${NodeOS.cpus().length} cores, load ${NodeOS.loadavg()
    .map((n) => n.toFixed(2))
    .join(" ")} at start`,
  "Claude CLI": Bun.spawnSync(["claude", "--version"]).stdout.toString().trim(),
  "Codex CLI": Bun.spawnSync(["codex", "--version"]).stdout.toString().trim(),
};

const runSide = async (side: Side, rep: number) => {
  const repoDir = NodePath.join(workRoot, `${side}-${rep}`);
  const fixtureHead = createFixtureRepo(REPO_ROOT, repoDir);
  const provider = providerOf(side);
  const ctx: SideContext = {
    provider,
    model: modelOf(side),
    repoDir,
    capture: provider === "claude" ? capture : null,
    timeoutMs: Number(values["timeout-ms"]),
    log,
  };
  log(`${side} rep ${rep} in ${repoDir}`);
  const started = performance.now();
  const turns =
    side === "raw-claude"
      ? await runRawClaude(ctx)
      : side === "raw-codex"
        ? await runRawCodex(ctx)
        : await runScuttle(
            ctx,
            serverMainOf(side === "scuttle-before" ? values["before-root"]! : REPO_ROOT),
          );
  runs.push({
    side,
    provider,
    rep,
    model: ctx.model,
    fixtureHead,
    turns,
    finalTests: runFixtureTests(repoDir),
    wallMs: Math.round(performance.now() - started),
  });
};

const writeResults = (notes: ReadonlyArray<string>) => {
  const summaries = sides
    .map((side) => ({ side, runs: runs.filter((run) => run.side === side) }))
    .filter((entry) => entry.runs.length > 0)
    .map((entry) => ({ side: entry.side, summary: summarizeSide(entry.runs) }));
  NodeFS.writeFileSync(jsonPath, `${JSON.stringify({ meta, summaries, runs }, null, 2)}\n`);
  NodeFS.writeFileSync(
    mdPath,
    renderMarkdown({
      title: `Scuttle vs raw harness — round ${values.round}`,
      meta,
      sides: summaries,
      notes,
    }),
  );
};

const order = [
  ...sides.filter((side) => providerOf(side) === "claude"),
  ...sides.filter((side) => providerOf(side) === "codex"),
];
try {
  for (const provider of ["claude", "codex"] as const) {
    const group = order.filter((side) => providerOf(side) === provider);
    for (let rep = 1; rep <= reps && group.length > 0; rep += 1) {
      for (const side of group) {
        await runSide(side, rep);
        writeResults([]);
      }
    }
  }
  writeResults([]);
  log(`wrote ${jsonPath} and ${mdPath}`);
} finally {
  capture.stop();
  NodeFS.rmSync(workRoot, { recursive: true, force: true });
}
