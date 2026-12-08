import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  fileGrade,
  type HardTask,
  type HiddenGrade,
  hiddenGrade,
  parseJunit,
} from "./hardCodingBenchModel.ts";

export const CORPUS_ROOT = NodePath.join(import.meta.dir, "hardCorpus");

/** Every hidden-test file runs in an exotic zone so local-time bugs show. */
export const GRADING_TZ = "Pacific/Chatham";

const taskDir = (task: HardTask) => NodePath.join(CORPUS_ROOT, task);

const listFiles = (root: string, dir = root): ReadonlyArray<string> =>
  NodeFS.readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === ".git" ? [] : listFiles(root, path);
      return [NodePath.relative(root, path)];
    })
    .toSorted();

const sha256 = (path: string) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(path)).digest("hex");

export const hiddenTestFiles = (task: HardTask): ReadonlyArray<string> =>
  listFiles(NodePath.join(taskDir(task), "hidden-tests")).filter((f) => f.endsWith(".test.ts"));

export interface Sandbox {
  readonly workdir: string;
  readonly prompt: string;
  readonly files: ReadonlyArray<string>;
  readonly baseCommit: string;
}

const git = (cwd: string, ...args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0)
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr.toString().trim()}`);
  return result.stdout.toString().trim();
};

/** A clean git repository holding only `starter/`. Hidden tests and the reference never enter it. */
export const renderSandbox = (task: HardTask, root: string): Sandbox => {
  const workdir = NodePath.join(root, "repo");
  NodeFS.rmSync(root, { recursive: true, force: true });
  NodeFS.mkdirSync(root, { recursive: true });
  NodeFS.cpSync(NodePath.join(taskDir(task), "starter"), workdir, { recursive: true });
  git(workdir, "init", "--quiet", "--initial-branch=main");
  git(workdir, "add", "-A");
  git(
    workdir,
    "-c",
    "user.name=bench",
    "-c",
    "user.email=bench@localhost",
    "commit",
    "--quiet",
    "--no-gpg-sign",
    "-m",
    `chore: ${task} starter`,
  );
  const sandbox = {
    workdir,
    prompt: NodeFS.readFileSync(NodePath.join(taskDir(task), "PROMPT.md"), "utf8"),
    files: listFiles(workdir),
    baseCommit: git(workdir, "rev-parse", "HEAD"),
  };
  assertNoLeak(task, sandbox.workdir);
  return sandbox;
};

/** Fails when any hidden-test or reference file shows up in a sandbox by name or by content. */
export const assertNoLeak = (task: HardTask, workdir: string) => {
  const hiddenRoot = NodePath.join(taskDir(task), "hidden-tests");
  const hidden = listFiles(hiddenRoot);
  const hiddenHashes = new Set(hidden.map((f) => sha256(NodePath.join(hiddenRoot, f))));
  const hiddenNames = new Set(hidden.map((f) => NodePath.basename(f)));
  const prompt = NodeFS.readFileSync(NodePath.join(taskDir(task), "PROMPT.md"), "utf8");
  for (const file of listFiles(workdir)) {
    const path = NodePath.join(workdir, file);
    if (hiddenNames.has(NodePath.basename(file)) || hiddenHashes.has(sha256(path)))
      throw new Error(`${task}: hidden test material leaked into the sandbox as ${file}`);
  }
  for (const name of hiddenNames) {
    if (prompt.includes(name)) throw new Error(`${task}: PROMPT.md names hidden test file ${name}`);
  }
};

const gradingEnv = (): Record<string, string | undefined> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("CLAUDE") && !key.startsWith("ANTHROPIC") && key !== "AI_AGENT",
    ),
  ),
  TZ: GRADING_TZ,
  NO_COLOR: "1",
});

/**
 * Copies only the candidate's `src/` into a fresh scaffold (the starter's package.json and
 * tsconfig.json plus the hidden tests), so edited tests, configs or preloads cannot change the
 * grade. Each hidden file runs in its own `bun test` process with a deadline, so one hang or crash
 * costs only that file's tests.
 */
export const gradeSource = async (input: {
  readonly task: HardTask;
  readonly srcDir: string;
  readonly scratch: string;
  readonly expected: Readonly<Record<string, number>> | null;
  readonly fileTimeoutMs: number;
}): Promise<HiddenGrade> => {
  const root = NodePath.join(input.scratch, `grade-${NodeCrypto.randomUUID()}`);
  const reports = NodePath.join(input.scratch, `reports-${NodeCrypto.randomUUID()}`);
  NodeFS.mkdirSync(root, { recursive: true });
  NodeFS.mkdirSync(reports, { recursive: true });
  for (const name of ["package.json", "tsconfig.json"])
    NodeFS.copyFileSync(
      NodePath.join(taskDir(input.task), "starter", name),
      NodePath.join(root, name),
    );
  if (NodeFS.existsSync(input.srcDir))
    NodeFS.cpSync(input.srcDir, NodePath.join(root, "src"), {
      recursive: true,
      dereference: false,
    });
  NodeFS.cpSync(NodePath.join(taskDir(input.task), "hidden-tests"), NodePath.join(root, "tests"), {
    recursive: true,
  });
  const files = [];
  try {
    for (const file of hiddenTestFiles(input.task)) {
      const outfile = NodePath.join(reports, `${NodeCrypto.randomUUID()}.xml`);
      const proc = Bun.spawn(
        ["bun", "test", `tests/${file}`, "--reporter=junit", `--reporter-outfile=${outfile}`],
        { cwd: root, env: gradingEnv(), stdout: "ignore", stderr: "pipe", stdin: "ignore" },
      );
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill("SIGKILL");
      }, input.fileTimeoutMs);
      const stderr = await new Response(proc.stderr).text();
      await proc.exited;
      clearTimeout(timer);
      const cases = NodeFS.existsSync(outfile)
        ? parseJunit(NodeFS.readFileSync(outfile, "utf8"))
        : null;
      const expected = input.expected?.[file] ?? cases?.length ?? 0;
      files.push(
        fileGrade(file, expected, cases, { timedOut, error: stderr.trim().slice(-400) || null }),
      );
    }
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
    NodeFS.rmSync(reports, { recursive: true, force: true });
  }
  return hiddenGrade(files);
};

export interface TaskValidation {
  readonly task: HardTask;
  readonly reference: HiddenGrade;
  readonly starter: HiddenGrade;
  readonly expected: Readonly<Record<string, number>>;
}

/**
 * Proves a task is gradeable: the reference passes every hidden test, the untouched starter fails
 * at least one, and a rendered sandbox holds no hidden-test material.
 */
export const validateTask = async (
  task: HardTask,
  scratch: string,
  fileTimeoutMs: number,
): Promise<TaskValidation> => {
  const dir = taskDir(task);
  const reference = await gradeSource({
    task,
    srcDir: NodePath.join(dir, "reference", "src"),
    scratch,
    expected: null,
    fileTimeoutMs,
  });
  const expected = Object.fromEntries(reference.files.map((f) => [f.file, f.expected]));
  const broken = reference.files.filter((f) => f.expected === 0 || f.passed !== f.expected);
  if (broken.length > 0) {
    const detail = broken
      .map((f) => `${f.file} ${f.passed}/${f.expected} ${f.error ?? ""}`)
      .join("; ");
    throw new Error(`${task}: the reference does not pass every hidden test: ${detail}`);
  }
  const starter = await gradeSource({
    task,
    srcDir: NodePath.join(dir, "starter", "src"),
    scratch,
    expected,
    fileTimeoutMs,
  });
  if (starter.passed >= starter.total)
    throw new Error(`${task}: the starter already passes all ${starter.total} hidden tests`);
  renderSandbox(task, NodePath.join(scratch, `leak-check-${task}`));
  NodeFS.rmSync(NodePath.join(scratch, `leak-check-${task}`), { recursive: true, force: true });
  return { task, reference, starter, expected };
};
