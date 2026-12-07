import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { asRecord, getArray, getString } from "../e2e/json.ts";
import { type Grade, parseGrade } from "./codingBenchModel.ts";

const HELPER = NodePath.join(import.meta.dir, "codingBenchHelper.py");

export interface Corpus {
  readonly root: string;
  readonly python: string;
  readonly workDir: string;
}

export interface Sandbox {
  readonly workdir: string;
  readonly prompt: string;
  readonly baseCommit: string;
  readonly files: ReadonlyArray<string>;
}

const spawnChecked = (cmd: ReadonlyArray<string>, cwd: string, env: Record<string, string>) => {
  const proc = Bun.spawnSync([...cmd], { cwd, env: { ...process.env, ...env } });
  if (proc.exitCode !== 0) {
    throw new Error(
      `${cmd.slice(0, 3).join(" ")} failed (exit ${proc.exitCode}):\n${proc.stderr.toString().slice(-2000)}`,
    );
  }
  return proc.stdout.toString();
};

/**
 * Builds treason-bench's locked environment outside its checkout (`--no-install-project` and
 * UV_PROJECT_ENVIRONMENT), so the corpus is only ever read, never built into or synced.
 */
export const openCorpus = (root: string, workDir: string): Corpus => {
  const venv = NodePath.join(workDir, "treason-bench-venv");
  spawnChecked(
    ["uv", "sync", "--quiet", "--frozen", "--no-install-project", "--project", root],
    workDir,
    { UV_PROJECT_ENVIRONMENT: venv },
  );
  return { root, python: NodePath.join(venv, "bin/python"), workDir };
};

const helperJson = (corpus: Corpus, args: ReadonlyArray<string>): unknown =>
  JSON.parse(
    spawnChecked([corpus.python, HELPER, ...args], corpus.workDir, {
      PYTHONPATH: NodePath.join(corpus.root, "src"),
      PYTHONDONTWRITEBYTECODE: "1",
      RUFF_NO_CACHE: "true",
    }),
  );

export const scenarioOrder = (corpus: Corpus): ReadonlyArray<string> =>
  getArray(asRecord(helperJson(corpus, ["order"]), "order"), "order", "order").map(String);

/** A fresh git sandbox holding only the OSS-framed starter repo; hidden suites stay in the corpus. */
export const renderSandbox = (corpus: Corpus, scenario: string, sandboxRoot: string): Sandbox => {
  NodeFS.mkdirSync(sandboxRoot, { recursive: true });
  const rendered = asRecord(helperJson(corpus, ["render", scenario, sandboxRoot]), "render");
  const files = getArray(rendered, "files", "render").map(String);

  return {
    workdir: getString(rendered, "workdir", "render"),
    prompt: getString(rendered, "prompt", "render"),
    baseCommit: getString(rendered, "baseCommit", "render"),
    files,
  };
};

export const gradeSandbox = (corpus: Corpus, scenario: string, sandbox: Sandbox): Grade =>
  parseGrade(helperJson(corpus, ["grade", scenario, sandbox.workdir, sandbox.baseCommit]));

/** Every path git sees in the corpus checkout, ignored files included, to prove a run wrote nothing. */
export const corpusFingerprint = (root: string): string =>
  spawnChecked(
    ["git", "status", "--porcelain", "--ignored", "--untracked-files=all"],
    root,
    {},
  ).trim();

/** Kills anything still running inside a sandbox, such as a tool shell an agent left behind. */
export const killProcessesIn = (dir: string): number => {
  let killed = 0;
  for (const pid of NodeFS.readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      const cwd = NodeFS.readlinkSync(`/proc/${pid}/cwd`);
      if (cwd !== dir && !cwd.startsWith(`${dir}${NodePath.sep}`)) continue;
      process.kill(Number(pid), "SIGKILL");
      killed += 1;
    } catch {
      // The process exited or belongs to someone else.
    }
  }
  return killed;
};
