import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Harness } from "./harness.ts";
import { asRecord, getArray, getString, optString, records } from "./json.ts";

const git = (cwd: string, args: ReadonlyArray<string>) => {
  const res = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  return { ok: res.exitCode === 0, out: res.stdout.toString(), err: res.stderr.toString().trim() };
};

const nonEmptyLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

export const localBranches = (repo: string): ReadonlySet<string> =>
  new Set(
    nonEmptyLines(git(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]).out),
  );

const canonical = (path: string) =>
  NodeFS.existsSync(path) ? NodeFS.realpathSync(path) : NodePath.resolve(path);

export const worktreePaths = (repo: string): ReadonlySet<string> =>
  new Set(
    nonEmptyLines(git(repo, ["worktree", "list", "--porcelain"]).out)
      .filter((line) => line.startsWith("worktree "))
      .map((line) => canonical(line.slice("worktree ".length))),
  );

const deleteCheckpointRefs = (repo: string, threadId: string) => {
  const prefix = `refs/scuttle/checkpoints/${threadId}/`;
  for (const ref of nonEmptyLines(git(repo, ["for-each-ref", "--format=%(refname)", prefix]).out)) {
    git(repo, ["update-ref", "-d", ref]);
  }
};

interface OwnedCheckout {
  readonly threadId: string;
  readonly branches: ReadonlyArray<string>;
  readonly worktreePath: string | null;
}

// A worker may switch or rename branches (e.g. to push one), so the thread record is not enough.
const headBranch = (worktreePath: string): string | null => {
  const res = git(worktreePath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  return res.ok ? res.out.trim() : null;
};

const collectCheckouts = async (h: Harness, projectId: string) => {
  const workspace = asRecord(await h.apiOk("GET", "/api/workspace"), "workspace");
  const threads = records(getArray(workspace, "threads"), "threads").filter(
    (thread) => thread.projectId === projectId,
  );
  return threads.flatMap((thread): ReadonlyArray<OwnedCheckout> => {
    const worktreePath = optString(thread, "worktreePath") ?? null;
    const present = worktreePath !== null && NodeFS.existsSync(worktreePath);
    const branches = [
      optString(thread, "branch"),
      present ? headBranch(worktreePath) : null,
    ].filter((branch) => typeof branch === "string");
    return [{ threadId: getString(thread, "id", "thread"), branches, worktreePath }];
  });
};

const deleteIgnoring404 = async (h: Harness, path: string, log: (line: string) => void) => {
  const res = await h.api("DELETE", path);
  if (res.status >= 400 && res.status !== 404) {
    log(`teardown: DELETE ${path} -> ${res.status}: ${JSON.stringify(res.body)}`);
  }
};

const saveDiffs = (repo: string, checkouts: ReadonlyArray<OwnedCheckout>, outDir: string) => {
  const base = git(repo, ["rev-parse", "HEAD"]).out.trim();
  for (const { branches, worktreePath } of checkouts) {
    if (worktreePath === null || !NodeFS.existsSync(worktreePath)) continue;
    git(worktreePath, ["add", "--intent-to-add", "."]);
    const mergeBase = git(worktreePath, ["merge-base", "HEAD", base]).out.trim() || base;
    const diff = git(worktreePath, ["diff", mergeBase]).out;
    if (diff.length === 0) continue;
    const name = (branches.at(-1) ?? NodePath.basename(worktreePath)).replaceAll("/", "_");
    NodeFS.writeFileSync(NodePath.join(outDir, `${name}.diff`), diff);
  }
};

export interface TeardownInput {
  readonly h: Harness;
  readonly repo: string;
  readonly branchesBefore: ReadonlySet<string>;
  readonly worktreesBefore: ReadonlySet<string>;
  readonly projectId: string | null;
  readonly agentId: string | null;
  readonly outDir: string;
  readonly keepTemp: boolean;
  readonly log: (line: string) => void;
}

// Local cleanup only: pushed branches and pull requests on the remote are never touched.
export const teardownDogfood = async (input: TeardownInput) => {
  const { h, repo, log } = input;
  const checkouts = input.projectId === null ? [] : await collectCheckouts(h, input.projectId);
  saveDiffs(repo, checkouts, input.outDir);
  if (input.keepTemp) return;
  if (input.agentId !== null) await deleteIgnoring404(h, `/api/agents/${input.agentId}`, log);
  if (input.projectId !== null) await deleteIgnoring404(h, `/api/projects/${input.projectId}`, log);
  for (const { worktreePath } of checkouts) {
    if (worktreePath === null || !NodeFS.existsSync(worktreePath)) continue;
    if (input.worktreesBefore.has(canonical(worktreePath))) continue;
    const res = git(repo, ["worktree", "remove", "--force", worktreePath]);
    log(`teardown: removed leftover worktree ${worktreePath}${res.ok ? "" : ` (${res.err})`}`);
  }
  git(repo, ["worktree", "prune"]);
  for (const { threadId } of checkouts) deleteCheckpointRefs(repo, threadId);
  for (const branch of new Set(checkouts.flatMap((checkout) => checkout.branches))) {
    if (input.branchesBefore.has(branch) || !localBranches(repo).has(branch)) continue;
    const res = git(repo, ["branch", "-D", branch]);
    log(`teardown: deleted run branch ${branch}${res.ok ? "" : ` (${res.err})`}`);
  }
};
