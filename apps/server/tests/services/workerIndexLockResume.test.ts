import { afterEach, beforeEach, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { AgentDelegation } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { RESUME_PROMPT } from "../../src/services/agent/agentWorkerResume.ts";
import { until } from "../support/crewHarness.ts";
import { gitSync, initGitRepo } from "../support/gitRepo.ts";
import { makeRestartHost, type RestartHost } from "../support/restartHost.ts";

const LONG_AGO = Date.UTC(2020, 0, 1) / 1000;

let host: RestartHost;
beforeEach(async () => {
  host = makeRestartHost();
  initGitRepo(host.root, "Agent", "agent@example.com");
  gitSync(host.root, "commit", "-q", "--allow-empty", "-m", "init");
  await host.start();
});
afterEach(() => host.dispose());

const startWorktreeWorker = async () => {
  const captain = await host.captain();
  const worker = Schema.decodeUnknownSync(AgentDelegation)(
    await host.request(`/api/agents/${captain.id}/delegations`, "POST", {
      role: "small",
      kind: "task",
      title: "Parser",
      brief: "Parser",
      runtime: "worktree",
    }),
  );
  await until(() => host.prompts.length > 0);
  const [thread] = host.sql<{ cwd: string }>(
    "SELECT cwd FROM threads WHERE id = ?",
    worker.childThreadId,
  );
  return thread!.cwd;
};

const resumed = () => host.prompts.some((prompt) => prompt.includes(RESUME_PROMPT));

const leaveLock = (worktree: string, content: string) => {
  const args = ["rev-parse", "--path-format=absolute", "--git-path", "index.lock"];
  const lock = NodePath.normalize(gitSync(worktree, ...args));
  NodeFS.writeFileSync(lock, content);
  NodeFS.utimesSync(lock, LONG_AGO, LONG_AGO);
  return lock;
};

it("clears an orphaned index.lock before a worker resumes", async () => {
  const worktree = await startWorktreeWorker();
  const lock = leaveLock(worktree, "");
  await host.restart();

  await until(resumed);
  expect(NodeFS.existsSync(lock)).toBe(false);
  NodeFS.writeFileSync(NodePath.join(worktree, "work.txt"), "work\n");
  gitSync(worktree, "add", "work.txt");
  gitSync(worktree, "commit", "-qm", "work");
});

it("resumes the worker when it leaves the index.lock alone", async () => {
  const lock = leaveLock(await startWorktreeWorker(), "DIRC");
  await host.restart();

  await until(resumed);
  expect(NodeFS.existsSync(lock)).toBe(true);
});
