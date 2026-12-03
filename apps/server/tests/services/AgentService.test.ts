import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import { passingProbe } from "../support/completionProbes.ts";
import { buildAgentStableContext } from "../../src/services/agent/agentContext.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as GithubIssueSyncService from "../../src/services/GithubIssueSyncService.ts";
import type { GitForgeOptions } from "../../src/services/GitForgeService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as WorktreeService from "../../src/services/WorktreeService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";

const waitUntil = async (
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2_000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for condition.");
};

const offlineWorktrees = Effect.flatMap(WorktreeService.WorktreeService, (worktrees) =>
  worktrees.updateSettings({ startFromOrigin: false }),
);

describe("AgentService", () => {
  let tempDir = "";
  const isolatedConfig = () => ({
    dbPath: ":memory:",
    dataDir: tempDir,
    worktreeRoot: NodePath.join(tempDir, "worktrees"),
  });
  let repoWithCommit = "";
  let emptyRepo = "";

  beforeAll(() => {
    tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-agent-test-"));
    repoWithCommit = makeTempGitRepo(tempDir, "widgets", {
      origin: "https://github.com/acme/widgets.git",
    });
    emptyRepo = makeTempGitRepo(tempDir, "empty-repo", { withCommit: false });
  });

  afterAll(() => {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  });

  it("records the local checkout branch when creating a bot and refreshes it when reopened", async () => {
    const repo = makeTempGitRepo(tempDir, "branch-checkout");
    const featureBranch = "dogfood/scuttle-test-loop1";
    gitSync(repo, "switch", "-c", featureBranch);

    const runtime = ManagedRuntime.make(makeAppLayer(isolatedConfig()));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: repo });
          expect(project.defaultBranch).toBe("main");

          const bot = yield* agents.create({ projectId: project.id, name: "Branch Bot" });
          const created = yield* threads.getDetail(bot.primaryThreadId);
          expect(created.thread.runtime).toBe("local");
          expect(created.thread.branch).toBe(featureBranch);

          gitSync(repo, "switch", "-c", "dogfood/follow-up");
          const reopened = yield* agents.getDetail(bot.id);
          expect(reopened.primaryThread.thread.branch).toBe("dogfood/follow-up");

          const saved = yield* threads.getDetail(bot.primaryThreadId);
          expect(saved.thread.branch).toBe("dogfood/follow-up");
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("uses the saved project default branch when Git cannot resolve a checkout branch", async () => {
    const repo = makeTempGitRepo(tempDir, "detached-checkout");
    gitSync(repo, "branch", "-m", "trunk");
    const plainDir = NodeFS.mkdtempSync(NodePath.join(tempDir, "plain-folder-"));

    const runtime = ManagedRuntime.make(makeAppLayer(isolatedConfig()));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: repo });
          expect(project.defaultBranch).toBe("trunk");
          gitSync(repo, "switch", "--detach");

          const detached = yield* agents.create({ projectId: project.id, name: "Detached Bot" });
          const detachedThread = yield* threads.getDetail(detached.primaryThreadId);
          expect(detachedThread.thread.branch).toBe("trunk");

          const plainProject = yield* projects.create({ path: plainDir });
          const plain = yield* agents.create({ projectId: plainProject.id, name: "Folder Bot" });
          const plainThread = yield* threads.getDetail(plain.primaryThreadId);
          expect(plainThread.thread.branch).toBe(plainProject.defaultBranch);
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("auto-seeds a named Agent per project with empty purpose, updates modelStack/instructions, and searches memories with FTS5", async () => {
    const runtime = ManagedRuntime.make(makeAppLayer(isolatedConfig()));
    try {
      const result = await runtime.runPromise(
        Effect.gen(function* () {
          yield* offlineWorktrees;
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const proj = yield* projects.create({ path: repoWithCommit, name: "widgets" });
          const seeded = yield* agents.list();
          const agent = seeded.find((a) => a.projectId === proj.id);
          expect(agent).toBeDefined();
          expect(agent!.name).toBe("Widgets");
          expect(agent!.purpose).toBe("");
          expect(agent!.instructionsMd).toContain("# Widgets");

          const detail = yield* agents.getDetail(agent!.id);
          expect(detail.primaryThread.thread.id).toBe(agent!.primaryThreadId);
          expect(detail.primaryThread.thread.status.kind).toBe("idle");
          expect(detail.primaryThread.turns).toHaveLength(0);

          const workhorseModel = {
            providerId: ProviderId.make("claude"),
            providerKind: "claude" as const,
            model: "claude-sonnet-5-5",
            effort: "medium" as const,
          };
          const updated = yield* agents.update(agent!.id, {
            name: "Widgets Lead",
            purpose: "Own the widgets repository",
            instructionsMd: "# Custom Skill\nAlways run bun test.",
            modelStack: {
              agent: agent!.modelSelection,
              workhorse: workhorseModel,
            },
            checkInIntervalMinutes: 30,
            pinned: true,
          });
          expect(updated.name).toBe("Widgets Lead");
          expect(updated.purpose).toBe("Own the widgets repository");
          expect(updated.modelStack.workhorse?.model).toBe("claude-sonnet-5-5");
          expect(updated.checkInIntervalMinutes).toBe(30);
          expect(updated.pinned).toBe(true);

          const m1 = yield* agents.createMemory(agent!.id, {
            category: "convention",
            title: "SQLite WAL mode",
            content: "Always open SQLite in WAL mode with foreign_keys ON.",
            pinned: true,
          });
          const m2 = yield* agents.createMemory(agent!.id, {
            category: "decision",
            title: "Router choice",
            content: "Use TanStack Router in apps/web.",
            pinned: false,
          });
          const m3 = yield* agents.createMemory(agent!.id, {
            category: "fact",
            title: "Verify command",
            content: "Run bun run check before commit.",
            pinned: false,
          });

          const ftsMatches = yield* agents.searchMemories(agent!.id, "SQLite WAL");
          expect(ftsMatches[0]?.id).toBe(m1.id);

          // Special characters must fall back safely without throwing an FTS5 syntax error.
          const specialMatches = yield* agents.searchMemories(agent!.id, "apps/web @foo:bar*");
          expect(specialMatches.some((m) => m.id === m2.id)).toBe(true);

          const updatedMem = yield* agents.updateMemory(agent!.id, m3.id, { pinned: true });
          expect(updatedMem.pinned).toBe(true);
          yield* agents.deleteMemory(agent!.id, m2.id);
          const remaining = yield* agents.listMemories(agent!.id);
          expect(remaining.map((m) => m.id)).not.toContain(m2.id);

          const { db } = yield* Sqlite.SqliteDatabase;
          const ctx = buildAgentStableContext({ db, agent: updated, apiBaseUrl: "http://x.test" });
          expect(ctx).toContain("<scuttle_agent_context>");
          expect(ctx).toContain("Always run bun test.");
          expect(ctx).toContain("workhorse: claude/claude-sonnet-5-5");
          expect(ctx).toContain("SQLite WAL mode");
          expect(ctx).toContain(`/api/agents/${agent!.id}/memories`);

          return { updated };
        }),
      );
      expect(result.updated.instructionsMd).toContain("Always run bun test.");
    } finally {
      await runtime.dispose();
    }
  });

  it("delegates PR work, falls back to local on commitless repos, runs completion hook, and syncs forge issues", async () => {
    const forgeState = {
      requests: [] as string[],
    };
    const forgeOptions: GitForgeOptions = {
      githubOAuthClientId: null,
      now: () => Date.now(),
      runner: () =>
        Effect.succeed({ exitCode: 1, stdout: "", stderr: "not installed", timedOut: false }),
      fetch: async (input) => {
        forgeState.requests.push(input);
        if (input.includes("/repos/acme/widgets/issues")) {
          return Response.json([
            {
              number: 17,
              node_id: "I_17",
              title: "Fix flaky sync",
              body: "Reproduce and stabilize sync.",
              html_url: "https://github.com/acme/widgets/issues/17",
              state: "open",
              updated_at: "2026-11-25T00:00:00Z",
              labels: [{ name: "bug" }],
            },
            {
              number: 18,
              node_id: "PR_18",
              title: "PR disguised as issue",
              body: "Should be skipped",
              html_url: "https://github.com/acme/widgets/pull/18",
              state: "open",
              updated_at: "2026-11-25T00:00:00Z",
              labels: [],
              pull_request: { url: "https://api.github.com/repos/acme/widgets/pulls/18" },
            },
          ]);
        }
        if (input.includes("/repos/acme/widgets/pulls")) {
          return Response.json([
            {
              number: 42,
              title: "Fix flaky sync",
              html_url: "https://github.com/acme/widgets/pull/42",
              state: "open",
              draft: false,
              merged_at: null,
              user: { login: "octo" },
              head: { ref: "fix/sync" },
              base: { ref: "main" },
              updated_at: "2026-11-25T00:00:00Z",
            },
          ]);
        }
        if (input === "https://api.github.com/user") {
          return Response.json({ login: "octo" });
        }
        return Response.json({}, { status: 404 });
      },
    };

    const recordedTurns: HarnessTurnInput[] = [];
    const runSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        recordedTurns.push(input);
        await Bun.sleep(15);
        return {
          finalText: "Implemented fix, tests pass. Opened https://github.com/acme/widgets/pull/42",
          costUsd: 1.25,
        };
      },
    );

    const runtime = ManagedRuntime.make(
      makeAppLayer(isolatedConfig(), forgeOptions, { completionProbe: passingProbe }),
    );
    const events: ServerPushEvent[] = [];

    try {
      const outcome = await runtime.runPromise(
        Effect.gen(function* () {
          yield* offlineWorktrees;
          const eventBus = yield* EventBus.EventBus;
          const unsub = eventBus.subscribe((event) => events.push(event));
          const projects = yield* ProjectService.ProjectService;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;

          const tokenReq = new Request("http://127.0.0.1/api/git/forges/token", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              forge: "github",
              token: "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            }),
          });
          const tokenRes = yield* handleApiRequest(tokenReq, new URL(tokenReq.url));
          expect(tokenRes?.status).toBe(200);

          const proj = yield* projects.create({ path: repoWithCommit, name: "widgets" });
          const emptyProj = yield* projects.create({ path: emptyRepo, name: "empty-repo" });
          const allAgents = yield* agents.list();
          const primaryAgent = allAgents.find((a) => a.projectId === proj.id)!;
          const emptyAgent = allAgents.find((a) => a.projectId === emptyProj.id)!;

          const localFallbackDelegation = yield* agents.delegateTask(emptyAgent.id, {
            role: "fast",
            kind: "task",
            title: "Bootstrap empty repo",
            brief: "Check initial files",
            runtime: "worktree",
          });
          const fallbackThread = yield* threads.getDetail(localFallbackDelegation.childThreadId);
          expect(fallbackThread.thread.runtime).toBe("local");

          const githubSync = yield* GithubIssueSyncService.GithubIssueSyncService;
          const syncStatus = yield* githubSync.syncNow(proj.id);
          expect(syncStatus.status.kind).toBe("synced");
          const synced = yield* agents.listIssues(primaryAgent.id);
          expect(synced).toHaveLength(1);
          expect(synced[0]!.key).toBe("GH-17");
          expect(synced[0]!.labels).toEqual(["bug"]);

          const localIssue = yield* agents.createIssue(primaryAgent.id, {
            title: "Add telemetry check",
            description: "Verify check-in counters",
          });
          expect(localIssue.key).toBe("WIDG-1");

          const assigned = yield* agents.assignIssue(primaryAgent.id, synced[0]!.id, {
            mode: "pr",
            role: "workhorse",
          });
          expect(assigned.mode).toBe("pr");
          if (assigned.mode !== "pr") throw new Error("unexpected mode");
          expect(assigned.issue.state).toBe("in_progress");
          expect(assigned.issue.assignedThreadId).toBe(assigned.delegation.childThreadId);
          expect(assigned.delegation.status).toBe("running");

          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some(
                (e) =>
                  e.kind === "agent.delegation.upserted" &&
                  e.delegation.id === assigned.delegation.id &&
                  e.delegation.status === "completed",
              ),
            ),
          );

          const detailAfter = yield* agents.getDetail(primaryAgent.id);
          const delegatedThread = yield* threads.getDetail(assigned.delegation.childThreadId);
          expect(delegatedThread.thread.costUsd).toBe(1.25);
          expect(delegatedThread.turns[0]?.costUsd).toBe(1.25);
          const settledDelegation = detailAfter.delegations.find(
            (d) => d.id === assigned.delegation.id,
          );
          const settledIssue = detailAfter.issues.find((i) => i.id === synced[0]!.id);
          expect(settledDelegation?.status).toBe("completed");
          expect(settledDelegation?.prUrl).toBe("https://github.com/acme/widgets/pull/42");
          expect(settledIssue?.state).toBe("in_review");
          expect(settledIssue?.prNumber).toBe(42);
          expect(detailAfter.agent.needsAttention).toBe(true);
          expect(detailAfter.agent.lastSummary).toContain("GH-17");

          const checkIn = yield* agents.runCheckIn(primaryAgent.id, { focus: "PR readiness" });
          expect(checkIn.openPrs).toBe(1);
          expect(checkIn.openIssues).toBe(2);
          expect(checkIn.summary).toContain("PR readiness");

          const agentTurn = yield* agents.sendTurn(primaryAgent.id, {
            prompt: "Summarize open issues",
          });
          expect(agentTurn.userMessage).toBe("Summarize open issues");
          yield* Effect.promise(() =>
            waitUntil(() =>
              recordedTurns.some(
                (t) =>
                  t.extraEnv?.SCUTTLE_AGENT_ID === primaryAgent.id &&
                  t.prompt.includes("<scuttle_agent_context>"),
              ),
            ),
          );
          yield* threads.remove(assigned.delegation.childThreadId);
          unsub();
          return { agentId: primaryAgent.id };
        }),
      );

      const agentCall = recordedTurns.find(
        (t) =>
          t.extraEnv?.SCUTTLE_AGENT_ID === outcome.agentId &&
          t.prompt.includes("<scuttle_agent_context>"),
      );
      expect(agentCall).toBeDefined();
      expect(agentCall!.extraEnv?.SCUTTLE_API_URL).toContain("http://");
      expect(agentCall!.prompt).toContain("Summarize open issues");
    } finally {
      runSpy.mockRestore();
      await runtime.dispose();
    }
  });
});
