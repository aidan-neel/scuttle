import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  binaryPathsFromNumstat,
  type GraderRun,
  gradeTests,
  type SliceTask,
} from "./sweBenchProModel.ts";

export interface Spawned {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

/** Runs a command with a hard deadline; the child is killed when it passes. */
export const run = async (
  cmd: ReadonlyArray<string>,
  options: { readonly cwd?: string; readonly timeoutMs?: number } = {},
): Promise<Spawned> => {
  const proc = Bun.spawn([...cmd], {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill("SIGKILL");
  }, options.timeoutMs ?? 600_000);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  return { exitCode, stdout, stderr, timedOut };
};

const checked = async (cmd: ReadonlyArray<string>, options: Parameters<typeof run>[1] = {}) => {
  const result = await run(cmd, options);
  if (result.exitCode !== 0 || result.timedOut)
    throw new Error(
      `${cmd.slice(0, 4).join(" ")} failed (exit ${result.exitCode}${result.timedOut ? ", timed out" : ""}): ${result.stderr.slice(-1500)}`,
    );
  return result.stdout;
};

const HOST_UID = process.getuid?.() ?? 1000;
const HOST_GID = process.getgid?.() ?? 1000;

/** `/app` for nearly every image; a few SWE-bench Pro images keep the repository at `/testbed`. */
const REPO_DIR_PROBE = "if [ -d /app/.git ]; then echo /app; else echo /testbed; fi";

export const ensureImage = async (image: string, log: (line: string) => void) => {
  const present = await run(["docker", "image", "inspect", "--format", "{{.Id}}", image]);
  if (present.exitCode === 0) return;
  log(`pulling ${image}`);
  await checked(["docker", "pull", "-q", image], { timeoutMs: 1_800_000 });
};

export const repoDirOf = async (image: string) =>
  (await checked(["docker", "run", "--rm", image, "sh", "-c", REPO_DIR_PROBE])).trim();

/**
 * Copies the image's checkout (with its installed dependencies) to `dest` on the host, owned by the
 * host user, and proves it sits clean at the task's base commit.
 */
export const materializeWorkspace = async (task: SliceTask, dest: string) => {
  NodeFS.mkdirSync(dest, { recursive: true });
  const repoDir = await repoDirOf(task.image);
  await checked(
    [
      "docker",
      "run",
      "--rm",
      "--network",
      "none",
      "-v",
      `${dest}:/out`,
      task.image,
      "sh",
      "-c",
      `cp -a ${repoDir}/. /out/ && chown -R ${HOST_UID}:${HOST_GID} /out`,
    ],
    { timeoutMs: 1_800_000 },
  );
  const head = (await checked(["git", "rev-parse", "HEAD"], { cwd: dest })).trim();
  if (head !== task.baseCommit)
    throw new Error(`${task.instanceId}: workspace HEAD ${head} is not base ${task.baseCommit}`);
  const dirty = (await checked(["git", "status", "--porcelain"], { cwd: dest })).trim();
  if (dirty !== "")
    throw new Error(`${task.instanceId}: workspace is not clean:\n${dirty.slice(0, 500)}`);
  return repoDir;
};

export const RUN_TESTS_PATH = "/bench/run_tests.sh";

/**
 * A long-lived container for the agent: the host workspace mounted at the repository path, no
 * network (as in ScaleAI's locked agent phase), and the official `run_script.sh` copied in. The
 * hidden test patch, test lists and verifier never enter it.
 */
export const startLiveContainer = async (input: {
  readonly task: SliceTask;
  readonly name: string;
  readonly workspace: string;
  readonly repoDir: string;
}) => {
  await run(["docker", "rm", "-f", input.name]);
  await checked([
    "docker",
    "run",
    "-d",
    "--name",
    input.name,
    "--network",
    "none",
    "-v",
    `${input.workspace}:${input.repoDir}`,
    "-w",
    input.repoDir,
    input.task.image,
    "tail",
    "-f",
    "/dev/null",
  ]);
  await checked(["docker", "exec", input.name, "mkdir", "-p", NodePath.dirname(RUN_TESTS_PATH)]);
  await checked([
    "docker",
    "cp",
    NodePath.join(input.task.taskDir, "tests", "run_script.sh"),
    `${input.name}:${RUN_TESTS_PATH}`,
  ]);
  await checked([
    "docker",
    "exec",
    input.name,
    "git",
    "config",
    "--global",
    "--add",
    "safe.directory",
    "*",
  ]);
};

/** Hands files the container wrote back to the host user, then removes the container. */
export const stopLiveContainer = async (name: string, repoDir: string) => {
  await run(["docker", "exec", name, "chown", "-R", `${HOST_UID}:${HOST_GID}`, repoDir], {
    timeoutMs: 600_000,
  });
  await run(["docker", "rm", "-f", name]);
};

/**
 * The agent's change as one text patch against the base commit: tracked edits, commits and new
 * files that `.gitignore` admits. Binary files are left out because `git apply` cannot take them
 * without full indexes. The index is restored afterwards.
 */
export const extractPatch = async (workspace: string, baseCommit: string): Promise<string> => {
  await checked(["git", "add", "-A"], { cwd: workspace, timeoutMs: 600_000 });
  try {
    const numstat = await checked(["git", "diff", "--cached", "--numstat", baseCommit], {
      cwd: workspace,
    });
    const excludes = binaryPathsFromNumstat(numstat).map((p) => `:(exclude,literal)${p}`);
    return await checked(["git", "diff", "--cached", baseCommit, "--", ".", ...excludes], {
      cwd: workspace,
    });
  } finally {
    await run(["git", "reset", "-q"], { cwd: workspace });
  }
};

/** ScaleAI's `patch_replay` apply chain, run in the pristine container. */
const APPLY =
  "cd /app 2>/dev/null || cd /testbed; git apply --verbose /tmp/model.patch " +
  "|| git apply --3way /tmp/model.patch || patch --fuzz=3 -p1 -i /tmp/model.patch";

/**
 * Grades a patch the official way: a fresh container from the task image, the patch applied, then
 * ScaleAI's unchanged `tests/test.sh`, which resets every test file, applies the hidden test patch,
 * runs `run_script.sh`, parses with `parser.py` and writes `reward.txt`. Nothing from the agent's
 * container or workspace is reused.
 */
export const gradePatch = async (input: {
  readonly task: SliceTask;
  readonly patch: string;
  readonly name: string;
  readonly logDir: string;
  readonly timeoutMs: number;
}): Promise<GraderRun> => {
  const started = performance.now();
  NodeFS.mkdirSync(input.logDir, { recursive: true });
  const patchFile = NodePath.join(input.logDir, "model.patch");
  NodeFS.writeFileSync(patchFile, input.patch);
  await run(["docker", "rm", "-f", input.name]);
  try {
    await checked([
      "docker",
      "run",
      "-d",
      "--name",
      input.name,
      "-v",
      `${NodePath.join(input.task.taskDir, "tests")}:/tests:ro`,
      input.task.image,
      "tail",
      "-f",
      "/dev/null",
    ]);
    // Harbor mounts this directory; test.sh only creates it in its exit trap, after copying output.json.
    await checked(["docker", "exec", input.name, "mkdir", "-p", "/logs/verifier"]);
    let applyLog = "empty patch; nothing applied";
    let patchApplied = input.patch.trim() === "";
    if (!patchApplied) {
      await checked(["docker", "cp", patchFile, `${input.name}:/tmp/model.patch`]);
      const apply = await run(["docker", "exec", input.name, "bash", "-c", APPLY], {
        timeoutMs: 300_000,
      });
      patchApplied = apply.exitCode === 0;
      applyLog = `${apply.stdout}${apply.stderr}`.slice(-4000);
    }
    const seconds = Math.ceil(input.timeoutMs / 1000);
    const verify = await run(
      [
        "docker",
        "exec",
        input.name,
        "timeout",
        "-k",
        "10",
        String(seconds),
        "bash",
        "/tests/test.sh",
      ],
      { timeoutMs: input.timeoutMs + 60_000 },
    );
    NodeFS.writeFileSync(
      NodePath.join(input.logDir, "verifier.log"),
      `${verify.stdout}\n--- stderr ---\n${verify.stderr}`,
    );
    await run(["docker", "cp", `${input.name}:/logs/verifier/.`, input.logDir]);
    const outputFile = NodePath.join(input.logDir, "output.json");
    const output: unknown = NodeFS.existsSync(outputFile)
      ? JSON.parse(NodeFS.readFileSync(outputFile, "utf8"))
      : null;
    const rewardFile = NodePath.join(input.logDir, "reward.txt");
    const reward = NodeFS.existsSync(rewardFile)
      ? Number(NodeFS.readFileSync(rewardFile, "utf8").trim())
      : null;
    return {
      grade: gradeTests(input.task, output),
      reward,
      patchBytes: Buffer.byteLength(input.patch),
      patchApplied,
      applyLog,
      durationMs: Math.round(performance.now() - started),
      timedOut: verify.timedOut || verify.exitCode === 124,
    };
  } finally {
    await run(["docker", "rm", "-f", input.name]);
  }
};

/** Bytes free on the filesystem holding `path`. */
export const freeBytes = async (path = "/") => {
  const out = await checked(["df", "-B1", "--output=avail", path]);
  return Number(out.trim().split("\n").at(-1));
};

/** Removes every bench container left for a task, and its image when free disk falls below the floor. */
export const reclaimTaskDisk = async (
  task: SliceTask,
  containerPrefix: string,
  minFreeBytes: number,
  log: (line: string) => void,
) => {
  const ids = (
    await run(["docker", "ps", "-aq", "--filter", `name=^${containerPrefix}`])
  ).stdout.trim();
  if (ids !== "") await run(["docker", "rm", "-f", ...ids.split("\n")]);
  const free = await freeBytes();
  if (free >= minFreeBytes) return;
  log(`free disk ${(free / 1e9).toFixed(1)} GB is under the floor; removing ${task.image}`);
  await run(["docker", "rmi", task.image]);
};
