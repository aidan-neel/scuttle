import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Harness } from "./harness.ts";
import { asRecord, getRecord, getString, type JsonRecord, records } from "./json.ts";

interface ModelSelectionInput {
  readonly providerId: string;
  readonly providerKind: string;
  readonly model: string;
  readonly effort?: string;
}

export interface Fixture {
  readonly repoDir: string;
  readonly projectId: string;
  readonly model: ModelSelectionInput;
}

const git = (cwd: string, args: ReadonlyArray<string>) => {
  const result = Bun.spawnSync(
    ["git", "-c", "user.name=Scuttle E2E", "-c", "user.email=e2e@scuttle.invalid", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
  }
  return result.stdout.toString().trim();
};

export const initGitRepo = (dir: string) => {
  NodeFS.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  NodeFS.writeFileSync(NodePath.join(dir, "README.md"), "# Scuttle E2E fixture\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "init"]);
  return dir;
};

export const gitWorktrees = (dir: string): ReadonlyArray<string> =>
  git(dir, ["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));

export const addWorktree = (fx: Fixture, h: Harness, branch: string): string => {
  const path = NodePath.join(h.tempRoot, "extra-worktrees", branch.replace(/\//g, "-"));
  git(fx.repoDir, ["worktree", "add", "-q", "-b", branch, path]);
  return path;
};

const fakeProviderBinary = (h: Harness) => {
  const agentScript = NodePath.join(import.meta.dir, "fakeAcpAgent.ts");
  if (process.platform === "win32") {
    const binary = NodePath.join(h.tempRoot, "fake-acp-agent.exe");
    const build = Bun.spawnSync([
      process.execPath,
      "build",
      "--compile",
      agentScript,
      "--outfile",
      binary,
    ]);
    if (build.exitCode !== 0)
      throw new Error(`Fake provider build failed: ${build.stderr.toString()}`);
    return binary;
  }
  const wrapper = NodePath.join(h.tempRoot, "fake-acp-agent.sh");
  NodeFS.writeFileSync(
    wrapper,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(agentScript)} "$@"\n`,
    { mode: 0o755 },
  );
  return wrapper;
};

const installFakeProvider = async (h: Harness): Promise<ModelSelectionInput> => {
  const created = asRecord(
    await h.apiOk("POST", "/api/providers", {
      kind: "acp-registry",
      name: "E2E Fake",
      binaryPath: fakeProviderBinary(h),
      acpAgentId: "scuttle-e2e-fake",
    }),
    "provider",
  );
  const providerId = getString(created, "id", "provider");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const list = records(await h.apiOk("GET", "/api/providers"), "providers");
    const snapshot = list.find((p) => p.id === providerId);
    if (snapshot?.status === "ready") break;
    if (snapshot?.status === "unavailable") {
      throw new Error(`Fake provider unavailable: ${String(snapshot.message)}`);
    }
    await h.apiOk("POST", "/api/providers/refresh");
    await Bun.sleep(300);
  }
  return { providerId, providerKind: "acp-registry", model: "fake-fast" };
};

export const waitForProvider = async (
  h: Harness,
  providerId: string,
  log: (line: string) => void,
) => {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const providers = records(await h.apiOk("GET", "/api/providers"), "providers");
    const provider = providers.find((p) => p.id === providerId);
    const status = provider === undefined ? "missing" : String(provider.status);
    if (status === "ready") return provider;
    if (status !== "probing" && status !== "missing") {
      throw new Error(`Provider ${providerId} is ${status}: ${String(provider?.message ?? "")}`);
    }
    await Bun.sleep(1_000);
  }
  log(`provider ${providerId} still probing after 120s`);
  throw new Error(`Provider ${providerId} never became ready`);
};

export const createProject = async (h: Harness, path: string): Promise<string> => {
  const project = asRecord(await h.apiOk("POST", "/api/projects", { path }), "project");
  return getString(project, "id", "project");
};

export const setupFixture = async (h: Harness): Promise<Fixture> => {
  const repoDir = initGitRepo(NodePath.join(h.tempRoot, "repo"));
  const model = await installFakeProvider(h);
  const projectId = await createProject(h, repoDir);
  return { repoDir, projectId, model };
};

export const threadOf = (detail: unknown): JsonRecord =>
  getRecord(asRecord(detail, "threadDetail"), "thread", "threadDetail");

export const createThread = async (
  h: Harness,
  fx: Fixture,
  prompt: string,
  extra: JsonRecord = {},
): Promise<string> => {
  const detail = await h.apiOk("POST", "/api/threads", {
    projectId: fx.projectId,
    prompt,
    runtime: "local",
    branch: "main",
    modelSelection: fx.model,
    runtimeMode: "full-access",
    ...extra,
  });
  return getString(threadOf(detail), "id", "thread");
};

export const getThreadDetail = async (h: Harness, threadId: string) =>
  asRecord(await h.apiOk("GET", `/api/threads/${threadId}`), "threadDetail");

export const turnsOf = (detail: JsonRecord): ReadonlyArray<JsonRecord> =>
  records(detail.turns, "threadDetail.turns");

export const threadStatus = (detail: JsonRecord): string =>
  getString(getRecord(threadOf(detail), "status", "thread"), "kind", "thread.status");

export const waitForThread = async (
  h: Harness,
  threadId: string,
  predicate: (detail: JsonRecord) => boolean,
  timeoutMs = 30_000,
): Promise<JsonRecord> => {
  const deadline = Date.now() + timeoutMs;
  let last: JsonRecord | null = null;
  while (Date.now() < deadline) {
    last = await getThreadDetail(h, threadId);
    if (predicate(last)) return last;
    await Bun.sleep(200);
  }
  const status = last === null ? "unknown" : threadStatus(last);
  throw new Error(`Thread ${threadId} did not reach expected state (status ${status})`);
};

export const waitForIdle = (h: Harness, threadId: string, timeoutMs = 30_000) =>
  waitForThread(
    h,
    threadId,
    (detail) =>
      threadStatus(detail) === "idle" && turnsOf(detail).every((turn) => turn.status !== "running"),
    timeoutMs,
  );

export const waitForRunning = (h: Harness, threadId: string, timeoutMs = 15_000) =>
  waitForThread(h, threadId, (detail) => threadStatus(detail) === "running", timeoutMs);

export const createAgent = async (
  h: Harness,
  fx: Fixture,
  name: string,
  extra: JsonRecord = {},
): Promise<{ readonly agentId: string; readonly primaryThreadId: string }> => {
  const agent = asRecord(
    await h.apiOk("POST", "/api/agents", {
      projectId: fx.projectId,
      name,
      modelSelection: fx.model,
      startOnboarding: false,
      ...extra,
    }),
    "agent",
  );
  return {
    agentId: getString(agent, "id", "agent"),
    primaryThreadId: getString(agent, "primaryThreadId", "agent"),
  };
};
