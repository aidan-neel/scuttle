import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { asRecord, getString, isRecord } from "../e2e/json.ts";
import { run } from "./sweBenchProDocker.ts";
import {
  parseSliceManifest,
  parseSliceTask,
  parseTestList,
  type SliceTask,
} from "./sweBenchProModel.ts";
import { SWE_BENCH_PRO_SLICE, type SliceId } from "./sweBenchProSlice.ts";

const ROWS_URL =
  "https://datasets-server.huggingface.co/rows?dataset=ScaleAI%2FSWE-bench_Pro&config=hard&split=test&offset=0&length=51";
const UPSTREAM_GIT = "https://github.com/scaleapi/SWE-bench_Pro-os.git";

export const manifestPath = (root: string) => NodePath.join(root, "slice-10.json");

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && [...a].toSorted().every((name, i) => name === [...b].toSorted()[i]);

const checkedGit = async (args: ReadonlyArray<string>, cwd?: string) => {
  const result = await run(["git", ...args], { ...(cwd ? { cwd } : {}), timeoutMs: 600_000 });
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout.trim();
};

/** ScaleAI's checksummed v2 task tree; cloned once, then only read. */
const upstreamV2 = async (root: string) => {
  const checkout = NodePath.join(root, "upstream", "SWE-bench_Pro-os");
  if (!NodeFS.existsSync(NodePath.join(checkout, ".git"))) {
    NodeFS.mkdirSync(NodePath.dirname(checkout), { recursive: true });
    await checkedGit(["clone", "--quiet", "--depth", "1", UPSTREAM_GIT, checkout]);
  }
  return {
    v2: NodePath.join(checkout, "v2"),
    commit: await checkedGit(["rev-parse", "HEAD"], checkout),
  };
};

/** Verifies every file of the slice's task directories against `v2/SHA256SUMS`. */
const verifyChecksums = async (v2: string, ids: ReadonlyArray<SliceId>) => {
  const sums = NodeFS.readFileSync(NodePath.join(v2, "SHA256SUMS"), "utf8")
    .split("\n")
    .filter((line) => ids.some((id) => line.includes(`  tasks/${id}/`)));
  const listFile = NodePath.join(v2, "..", ".slice-sums");
  NodeFS.writeFileSync(listFile, `${sums.join("\n")}\n`);
  try {
    const result = await run(["sha256sum", "--quiet", "-c", listFile], { cwd: v2 });
    if (result.exitCode !== 0)
      throw new Error(`v2 checksum mismatch:\n${result.stdout}${result.stderr}`);
  } finally {
    NodeFS.rmSync(listFile, { force: true });
  }
  return sums.length;
};

/**
 * Fetches the 51 HARD rows, keeps the frozen slice, cross-checks each row against ScaleAI's v2 task
 * (`config.json` test lists, image, gold patch) and writes `slice-10.json`. Rows go in a separate
 * provenance file so the manifest stays readable.
 */
export const buildSliceManifest = async (root: string, log: (line: string) => void) => {
  const response = await fetch(ROWS_URL);
  if (!response.ok) throw new Error(`Hugging Face rows request failed: HTTP ${response.status}`);
  const body = asRecord(await response.json(), "rows response");
  const rows = (Array.isArray(body.rows) ? body.rows : [])
    .map((entry) => asRecord(isRecord(entry) ? entry.row : null, "row"))
    .filter((row) => SWE_BENCH_PRO_SLICE.some((id) => id === row.instance_id));
  const { v2, commit } = await upstreamV2(root);
  const hard51 = NodeFS.readFileSync(NodePath.join(v2, "hard51_ids.txt"), "utf8").split("\n");
  const files = await verifyChecksums(v2, SWE_BENCH_PRO_SLICE);
  const tasks: ReadonlyArray<SliceTask> = SWE_BENCH_PRO_SLICE.map((id) => {
    const row = rows.find((r) => r.instance_id === id);
    if (row === undefined) throw new Error(`${id} is not among the Hugging Face HARD rows`);
    if (!hard51.includes(id)) throw new Error(`${id} is not in v2/hard51_ids.txt`);
    const taskDir = NodePath.join(v2, "tasks", id);
    const config = asRecord(
      JSON.parse(NodeFS.readFileSync(NodePath.join(taskDir, "tests", "config.json"), "utf8")),
      "config.json",
    );
    const task = parseSliceTask({
      instanceId: id,
      repo: getString(row, "repo", id),
      language: getString(row, "repo_language", id),
      baseCommit: getString(row, "base_commit", id),
      image: getString(row, "docker_image", id),
      taskDir,
      failToPass: parseTestList(row.fail_to_pass),
      passToPass: parseTestList(row.pass_to_pass),
      selectedTests: parseTestList(row.selected_test_files_to_run),
    });
    if (!sameList(task.failToPass, parseTestList(config.fail_to_pass)))
      throw new Error(`${id}: fail_to_pass differs between Hugging Face and v2 config.json`);
    if (!sameList(task.passToPass, parseTestList(config.pass_to_pass)))
      throw new Error(`${id}: pass_to_pass differs between Hugging Face and v2 config.json`);
    const dockerfile = NodeFS.readFileSync(
      NodePath.join(taskDir, "environment", "Dockerfile"),
      "utf8",
    );
    if (!dockerfile.includes(task.image))
      throw new Error(`${id}: v2 Dockerfile uses another image`);
    return task;
  });
  const manifest = {
    source: { rows: ROWS_URL, upstream: `${UPSTREAM_GIT}@${commit}`, checksummedFiles: files },
    builtAt: new Date().toISOString(),
    tasks,
  };
  parseSliceManifest(manifest, SWE_BENCH_PRO_SLICE);
  NodeFS.mkdirSync(root, { recursive: true });
  NodeFS.writeFileSync(manifestPath(root), `${JSON.stringify(manifest, null, 2)}\n`);
  NodeFS.writeFileSync(
    NodePath.join(root, "slice-10.rows.json"),
    `${JSON.stringify(rows, null, 2)}\n`,
  );
  log(
    `wrote ${manifestPath(root)}: ${tasks.length} tasks, ${files} v2 files checksummed (${commit.slice(0, 12)})`,
  );
};

export const loadSlice = (root: string, ids: ReadonlyArray<SliceId>): ReadonlyArray<SliceTask> => {
  const file = manifestPath(root);
  if (!NodeFS.existsSync(file))
    throw new Error(`No slice manifest at ${file}; run with --build-slice first.`);
  return parseSliceManifest(JSON.parse(NodeFS.readFileSync(file, "utf8")), ids);
};

/** The agent-facing PR description from ScaleAI's `instruction.md`, pointed at the host checkout. */
export const instructionOf = (task: SliceTask) =>
  NodeFS.readFileSync(NodePath.join(task.taskDir, "instruction.md"), "utf8").replace(
    /A code repository is available in the `\/(app|testbed)` directory\./,
    "A code repository is checked out in your current working directory.",
  );

export const goldPatchOf = (task: SliceTask) =>
  NodeFS.readFileSync(NodePath.join(task.taskDir, "solution", "gold_patch.diff"), "utf8");
