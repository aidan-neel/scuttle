import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

/** The fixture is a pinned slice of `packages/shared`, so every run edits the same real code. */
export const FIXTURE_COMMIT = "fcc1efd5";
const FIXTURE_MODULES = ["agentName", "crewSteer", "cron", "object", "searchText", "speech"];
const FIXTURE_PATHS = [
  ...FIXTURE_MODULES.map((name) => `packages/shared/src/${name}.ts`),
  ...FIXTURE_MODULES.filter((name) => name !== "searchText").map(
    (name) => `packages/shared/tests/${name}.test.ts`,
  ),
];

const GIT_ENV = {
  GIT_AUTHOR_NAME: "Bench",
  GIT_AUTHOR_EMAIL: "bench@scuttle.invalid",
  GIT_COMMITTER_NAME: "Bench",
  GIT_COMMITTER_EMAIL: "bench@scuttle.invalid",
  GIT_AUTHOR_DATE: "2026-12-01T00:00:00Z",
  GIT_COMMITTER_DATE: "2026-12-01T00:00:00Z",
};

const run = (cmd: ReadonlyArray<string>, cwd: string) => {
  const proc = Bun.spawnSync([...cmd], { cwd, env: { ...process.env, ...GIT_ENV } });
  const output = `${proc.stdout.toString()}${proc.stderr.toString()}`;
  if (proc.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed in ${cwd}:\n${output}`);
  return output;
};

/** A fresh Git repo holding the pinned fixture at one fixed commit hash. */
export const createFixtureRepo = (repoRoot: string, dir: string): string => {
  NodeFS.mkdirSync(dir, { recursive: true });
  const archive = Bun.spawnSync(
    ["git", "archive", "--format=tar", FIXTURE_COMMIT, ...FIXTURE_PATHS],
    {
      cwd: repoRoot,
    },
  );
  if (archive.exitCode !== 0) throw new Error(`git archive failed: ${archive.stderr.toString()}`);
  Bun.spawnSync(["tar", "-x", "--strip-components=2", "-C", dir], { stdin: archive.stdout });
  NodeFS.writeFileSync(
    NodePath.join(dir, "package.json"),
    `${JSON.stringify({ name: "bench-fixture", private: true, type: "module" }, null, 2)}\n`,
  );
  run(["git", "init", "-q", "-b", "main"], dir);
  run(["git", "add", "-A"], dir);
  run(["git", "commit", "-q", "-m", "fixture"], dir);
  return run(["git", "rev-parse", "HEAD"], dir).trim();
};

export interface TestRun {
  readonly ok: boolean;
  readonly passed: number;
  readonly failed: number;
}

export const runFixtureTests = (dir: string, file?: string): TestRun => {
  const proc = Bun.spawnSync(["bun", "test", ...(file ? [file] : [])], { cwd: dir });
  const output = `${proc.stdout.toString()}${proc.stderr.toString()}`;
  const count = (label: string) => Number(new RegExp(`(\\d+) ${label}`).exec(output)?.[1] ?? 0);
  const passed = count("pass");
  const failed = count("fail");

  return { ok: proc.exitCode === 0 && failed === 0 && passed > 0, passed, failed };
};

export interface TurnCheck {
  readonly ok: boolean;
  readonly detail: string;
}

export interface FrozenTurn {
  readonly id: string;
  readonly prompt: string;
  readonly verify: (repoDir: string, reply: string) => TurnCheck;
}

const read = (dir: string, file: string) => NodeFS.readFileSync(NodePath.join(dir, file), "utf8");

const allOf = (checks: ReadonlyArray<readonly [boolean, string]>): TurnCheck => {
  const failed = checks.filter(([ok]) => !ok).map(([, label]) => label);
  return failed.length === 0
    ? { ok: true, detail: "all checks passed" }
    : { ok: false, detail: `failed: ${failed.join(", ")}` };
};

const yearlyResolves = (dir: string, preset: string) =>
  read(dir, "src/cron.ts").includes(`"${preset}"`) && /0 0 1 1 \*/.test(read(dir, "src/cron.ts"));

export const FROZEN_TURNS: ReadonlyArray<FrozenTurn> = [
  {
    id: "inspect",
    prompt:
      "Read src/cron.ts without editing anything. Reply with the preset names in PRESETS and the name of the exported function that parses a cron expression.",
    verify: (dir, reply) =>
      allOf([
        [["@hourly", "@daily", "@weekly", "@monthly"].every((p) => reply.includes(p)), "presets"],
        [reply.includes("parseCronExpression"), "parser name"],
        [run(["git", "status", "--porcelain"], dir).trim() === "", "no edits"],
      ]),
  },
  {
    id: "edit-preset",
    prompt:
      'Add a "@yearly" preset to PRESETS in src/cron.ts that expands to "0 0 1 1 *". Change nothing else.',
    verify: (dir) => allOf([[yearlyResolves(dir, "@yearly"), "@yearly preset"]]),
  },
  {
    id: "test-preset",
    prompt:
      'Add a test to tests/cron.test.ts asserting parseCronExpression("@yearly").expanded is "0 0 1 1 *". Then run `bun test tests/cron.test.ts` and reply with the pass and fail counts.',
    verify: (dir, reply) => {
      const tests = runFixtureTests(dir, "tests/cron.test.ts");
      return allOf([
        [read(dir, "tests/cron.test.ts").includes("@yearly"), "test mentions @yearly"],
        [tests.ok, `bun test (${tests.passed} pass, ${tests.failed} fail)`],
        [/\d+\s*pass/i.test(reply), "reply reports counts"],
      ]);
    },
  },
  {
    id: "alias-and-verify",
    prompt:
      'Add "@annually" as a second preset with the same expansion as "@yearly", add a test for it next to the @yearly test, run the whole suite with `bun test`, and fix anything that fails.',
    verify: (dir) => {
      const tests = runFixtureTests(dir);
      return allOf([
        [yearlyResolves(dir, "@annually"), "@annually preset"],
        [read(dir, "tests/cron.test.ts").includes("@annually"), "test mentions @annually"],
        [tests.ok, `bun test (${tests.passed} pass, ${tests.failed} fail)`],
      ]);
    },
  },
  {
    id: "summarize",
    prompt:
      "Run `git diff --stat` and reply with one line per changed file saying what changed. Do not edit files.",
    verify: (dir, reply) => {
      const changed = run(["git", "diff", "--name-only"], dir).trim().split("\n");
      return allOf([
        [changed.includes("src/cron.ts"), "src/cron.ts changed"],
        [changed.includes("tests/cron.test.ts"), "tests/cron.test.ts changed"],
        [reply.includes("cron.ts") && reply.includes("cron.test.ts"), "reply names both files"],
      ]);
    },
  },
];
