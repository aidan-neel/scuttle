import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ModelSelection, ProviderKind } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import type { DelegateTaskMcpResult } from "../../src/mcp/delegationMcpTypes.ts";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import { MAX_DELEGATION_DEPTH } from "../../src/services/agent/agentCrew.ts";
import { DELEGATION_RULE } from "../../src/services/agent/agentOrchestration.ts";
import {
  listDelegationsByParentThread,
  readDelegationByChildThreadId,
} from "../../src/services/agent/agentWorkStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const model = (providerId: ProviderKind, slug: string): ModelSelection => ({
  providerId: ProviderId.make(providerId),
  providerKind: providerId,
  model: slug,
});
const SONNET = model("claude", "claude-sonnet-5-5");
const OPUS = model("claude", "claude-opus-5-5");

describe("a crew of workers on one issue", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
    crew.useStack({ nano: SONNET, small: SONNET, medium: SONNET, large: OPUS, design: OPUS });
  });
  afterEach(() => crew.dispose());

  const as = (worker: DelegateTaskMcpResult): McpSessionContext => ({
    ...crew.captain,
    threadId: ThreadId.make(worker.childThreadId),
    delegationId: worker.delegationId,
  });
  type Args = Parameters<CrewHarness["mcp"]["delegateTask"]>[1];
  const start = async (title: string, args: Partial<Args> = {}, ctx = crew.captain) =>
    await crew.mcp.delegateTask(ctx, { title, brief: `Do ${title}`, ...args });
  const call = async (ctx: McpSessionContext, name: string, args: Record<string, unknown> = {}) => {
    const { handled, result } = await crew.mcp.dispatchExtension(name, args, ctx);
    expect(handled).toBe(true);
    return result;
  };
  const message = (ctx: McpSessionContext, target: string, text = "Please expose parse()") =>
    call(ctx, "scuttle_peer_message", { target, message: text });
  const row = (worker: DelegateTaskMcpResult) =>
    readDelegationByChildThreadId(crew.db, worker.childThreadId)!;
  const turnsOf = async (worker: DelegateTaskMcpResult) =>
    (await crew.run(crew.threads.getDetail(ThreadId.make(worker.childThreadId)))).turns;
  const firstPrompt = async (worker: DelegateTaskMcpResult) =>
    (await turnsOf(worker))[0]?.userMessage ?? "";

  describe("helper models", () => {
    it("are off by default for routine roles and for a call with no role", async () => {
      for (const role of ["nano", "small", "medium", "fast", "workhorse", undefined] as const) {
        const worker = await start(`routine ${role}`, {
          runtime: "local",
          ...(role ? { role } : {}),
        });
        expect([role, row(worker).modelSelection.helperModels]).toEqual([role, "off"]);
        expect(worker.helperModels).toBe("off");
      }
    });

    it("stay on for design and large roles unless the caller turns them off", async () => {
      for (const role of ["design", "large", "xlarge", "max"] as const) {
        const kept = await start(`${role} default`, { role, runtime: "local" });
        expect([role, row(kept).modelSelection.helperModels]).toEqual([role, undefined]);
      }
      const off = await start("large off", {
        role: "large",
        runtime: "local",
        helperModels: "off",
      });
      expect(row(off).modelSelection.helperModels).toBe("off");
    });
  });

  describe("shareWorktreeWith", () => {
    it("puts two workers in one worktree on one branch, by a key in any case", async () => {
      const first = await start("api");
      const second = await start("ui", { shareWorktreeWith: first.key!.toLowerCase() });
      const byThread = await start("docs", { shareWorktreeWith: first.childThreadId });
      for (const worker of [second, byThread]) {
        expect(worker.worktreePath).toBe(first.worktreePath!);
        expect(worker.branch).toBe(first.branch!);
      }
      const own = await start("other");
      expect(own.worktreePath).not.toBe(first.worktreePath!);
      const prompt = await firstPrompt(second);
      expect(prompt).toContain("## Shared Worktree");
      expect(prompt).toContain(`branch \`${first.branch}\``);
      expect(await firstPrompt(first)).not.toContain("## Shared Worktree");
    });

    it("shares a worker's own worktree with the helper it starts through self", async () => {
      const worker = await start("builder");
      const helper = await start("helper", { shareWorktreeWith: "self" }, as(worker));
      expect(helper.worktreePath).toBe(worker.worktreePath!);
      expect(row(helper).parentThreadId).toBe(ThreadId.make(worker.childThreadId));
    });

    it("rejects headBranch, the local runtime, unknown workers, and threads with no worktree", async () => {
      const first = await start("api");
      const local = await start("local", { runtime: "local" });
      const share = (args: Partial<Args>) => start("second", args);
      await expect(share({ shareWorktreeWith: first.key!, headBranch: "x" })).rejects.toThrow(
        "either shareWorktreeWith or headBranch",
      );
      await expect(share({ shareWorktreeWith: first.key!, runtime: "local" })).rejects.toThrow(
        'needs runtime "worktree"',
      );
      await expect(share({ shareWorktreeWith: "SCUT-999" })).rejects.toThrow("No worker");
      await expect(share({ shareWorktreeWith: local.key! })).rejects.toThrow(
        "does not run in a worktree",
      );
      await expect(share({ shareWorktreeWith: "self" })).rejects.toThrow(
        "This thread does not run in a worktree",
      );
      expect(crew.workers()).toHaveLength(2);
    });

    it("rejects a worktree that no longer exists on disk", async () => {
      const first = await start("gone");
      crew.finish("gone");
      await until(() => crew.active() === 0);

      crew.db
        .query("UPDATE threads SET worktree_path = ? WHERE id = ?")
        .run(NodePath.join(first.worktreePath!, "missing"), first.childThreadId);
      await expect(start("second", { shareWorktreeWith: first.key! })).rejects.toThrow(
        "no longer exists",
      );
    });

    it("keeps the worktree until the last thread on it is deleted", async () => {
      const first = await start("api");
      const second = await start("ui", { shareWorktreeWith: first.key! });
      const path = first.worktreePath!;
      crew.finish("api");
      crew.finish("ui");
      await until(() => crew.active() === 0);
      await crew.run(crew.threads.remove(ThreadId.make(first.childThreadId)));
      expect(NodeFS.existsSync(path)).toBe(true);
      await crew.run(crew.threads.remove(ThreadId.make(second.childThreadId)));
      await until(() => !NodeFS.existsSync(path));
    });

    const orchestrator = async () => {
      const agent = await crew.run(
        crew.agents.create({ kind: "orchestrator", name: "Scuttle", modelSelection: SONNET }),
      );
      const session: McpSessionContext = {
        ...crew.captain,
        threadId: agent.primaryThreadId,
        projectId: agent.projectId,
        agentId: agent.id,
      };
      return { agent, session };
    };

    it("shares a cross-project worker's worktree and defaults to the owner's project", async () => {
      const { agent, session } = await orchestrator();
      const first = await start("api", { projectId: crew.project.id }, session);
      const second = await start("ui", { shareWorktreeWith: first.key! }, session);
      expect(second.worktreePath).toBe(first.worktreePath!);
      expect(second.branch).toBe(first.branch!);
      const child = readThreadById(crew.db, ThreadId.make(second.childThreadId));
      expect(child?.projectId).toBe(crew.project.id);
      expect(child?.projectId).not.toBe(agent.projectId);
      expect(row(second).parentThreadId).toBe(agent.primaryThreadId);
    });

    it("refuses an explicit project that differs from the worktree owner's", async () => {
      const { agent, session } = await orchestrator();
      const first = await start("api", { projectId: crew.project.id }, session);
      const before = listDelegationsByParentThread(crew.db, agent.primaryThreadId).length;
      await expect(
        start("conflict", { projectId: agent.projectId, shareWorktreeWith: first.key! }, session),
      ).rejects.toThrow(`belongs to project "${crew.project.name}", not "${agent.projectName}"`);
      expect(listDelegationsByParentThread(crew.db, agent.primaryThreadId)).toHaveLength(before);
    });

    it("rejects a worker of an unrelated thread in another project", async () => {
      const { session } = await orchestrator();
      const other = await crew.run(
        crew.agents.create({ kind: "orchestrator", name: "Other", modelSelection: SONNET }),
      );
      const stranger = await crew.mcp.delegateTask(
        {
          ...crew.captain,
          threadId: other.primaryThreadId,
          projectId: other.projectId,
          agentId: other.id,
        },
        { projectId: crew.project.id, title: "stranger", brief: "x", runtime: "local" },
      );
      await expect(start("share", { shareWorktreeWith: stranger.key! }, session)).rejects.toThrow(
        "in your crew",
      );
    });
  });

  describe("scuttle_team_list", () => {
    it("lists self, parent, siblings, workers on the same issue, and children", async () => {
      const issue = await crew.createIssue();
      const first = await start("api", { issueId: issue.key });
      const second = await start("ui", { shareWorktreeWith: first.key! });
      const scout = await start("scout", { role: "nano", runtime: "local" }, as(first));
      const team = await call(as(first), "scuttle_team_list");
      expect(team).toMatchObject({
        self: {
          threadId: first.childThreadId,
          key: first.key,
          delegationId: first.delegationId,
          role: "medium",
          branch: first.branch,
          worktreePath: first.worktreePath,
        },
        parent: { threadId: crew.captain.threadId, kind: "agent", title: crew.agent.name },
        peers: [
          {
            key: second.key,
            delegationId: second.delegationId,
            childThreadId: second.childThreadId,
            title: "ui",
            status: "running",
            worktreePath: first.worktreePath,
            branch: first.branch,
            summary: null,
          },
        ],
        children: [{ key: scout.key, role: "nano" }],
      });
      expect(await call(crew.captain, "scuttle_team_list")).toMatchObject({
        parent: null,
        peers: [],
        children: [{ key: second.key }, { key: first.key }],
      });
      expect(await call(as(scout), "scuttle_team_list")).toMatchObject({
        parent: { kind: "worker", key: first.key, delegationId: first.delegationId },
        peers: [],
      });
    });

    it("counts a nested worker on the same issue as a peer", async () => {
      const issue = await crew.createIssue();
      const first = await start("api", { issueId: issue.key });
      const second = await start("ui", { issueId: issue.key, allowSecondWorker: true });
      const nested = await start(
        "nested",
        { issueId: issue.key, allowSecondWorker: true },
        as(second),
      );
      const team = await call(as(first), "scuttle_team_list");
      expect(team).toMatchObject({ peers: [{ key: second.key }, { key: nested.key }] });
    });
  });

  describe("scuttle_peer_message", () => {
    it("queues for a running worker without interrupting it, then settles once", async () => {
      const first = await start("api");
      const second = await start("ui");
      const sent = await message(as(second), first.key!.toLowerCase());
      expect(sent).toEqual({
        delivered: true,
        delivery: "queued",
        target: {
          key: first.key!,
          delegationId: first.delegationId,
          childThreadId: first.childThreadId,
          status: "running",
        },
      });
      expect((await turnsOf(first)).map((turn) => turn.status)).toEqual(["running"]);
      crew.finish("api");
      await until(
        async () => (await turnsOf(first)).length === 2 && row(first).status === "completed",
      );
      const turns = await turnsOf(first);
      expect(turns.map((turn) => [turn.status, turn.origin ?? "user"])).toEqual([
        ["completed", "user"],
        ["completed", "agent"],
      ]);
      expect(turns[1]?.userMessage).toBe(
        `[Peer message from ${second.key}]:\nPlease expose parse()`,
      );
      crew.finish("ui");
      await until(async () => (await crew.wakeups()).length === 1);
    });

    it("reopens a settled worker, which settles again with the new result", async () => {
      const first = await start("api");
      const second = await start("ui");
      crew.finish("api");
      await until(() => row(first).status === "completed");
      expect(await message(as(second), first.delegationId)).toMatchObject({
        delivery: "started",
        target: { status: "running" },
      });
      await until(() => row(first).resultSummary === "Ok.");
      expect(row(first).status).toBe("completed");
      crew.finish("ui");
      await until(async () => (await crew.wakeups()).length === 1);
    });

    it("rejects itself, canceled workers, unknown targets, and empty messages", async () => {
      const first = await start("api");
      const second = await start("ui");
      await expect(message(as(first), first.key!)).rejects.toThrow("is this thread");
      await expect(message(as(first), crew.captain.threadId)).rejects.toThrow("in your crew");
      await expect(message(as(first), second.key!, " ")).rejects.toThrow();
      await crew.run(crew.agents.cancelDelegationById(row(second).id));
      await expect(message(as(first), second.key!)).rejects.toThrow("was canceled");
    });

    it("cannot reach a worker of an unrelated thread or of another project", async () => {
      const first = await start("api");
      const other = await crew.run(
        crew.threads.createIdle({
          projectId: crew.project.id,
          title: "Unrelated",
          runtime: "local",
          branch: "main",
          modelSelection: SONNET,
        }),
      );
      const stranger = await crew.mcp.delegateTask(
        { ...crew.captain, agentId: undefined, threadId: other.id },
        { title: "stranger", brief: "x", role: "small", runtime: "local" },
      );
      for (const target of [stranger.key!, stranger.delegationId, stranger.childThreadId])
        await expect(message(as(first), target)).rejects.toThrow("in your crew");
      await expect(start("share", { shareWorktreeWith: stranger.key! })).rejects.toThrow(
        "in your crew",
      );
      crew.db.run("PRAGMA foreign_keys = OFF");
      const second = await start("ui");
      crew.db
        .query("UPDATE threads SET project_id = 'other' WHERE id = ?")
        .run(second.childThreadId);
      await expect(message(as(first), second.key!)).rejects.toThrow("in your crew");
      crew.db
        .query("UPDATE threads SET project_id = ? WHERE id = ?")
        .run(crew.project.id, second.childThreadId);
    });

    it("never lets a non-Antigravity worker message an Antigravity worker", async () => {
      const first = await start("api");
      const gemini = await start("gemini");
      await crew.started("gemini");
      crew.db
        .query(
          "UPDATE threads SET provider_id = 'antigravity', provider_kind = 'antigravity' WHERE id = ?",
        )
        .run(gemini.childThreadId);
      await expect(message(as(first), gemini.key!)).rejects.toThrow(/Antigravity/);
      await expect(message(crew.captain, gemini.key!)).rejects.toThrow(/Antigravity/);
      expect(await turnsOf(gemini)).toHaveLength(1);
      expect(crew.db.query("SELECT 1 FROM queued_turns").all()).toHaveLength(0);
      expect(await message(as(gemini), first.key!)).toMatchObject({ delivered: true });
    });

    it("keeps a queued message on the model it was checked against", async () => {
      const first = await start("api");
      const second = await start("ui");
      await message(as(second), first.key!);
      crew.db
        .query(
          "UPDATE threads SET provider_id = 'antigravity', provider_kind = 'antigravity' WHERE id = ?",
        )
        .run(first.childThreadId);
      crew.finish("api");
      await until(async () => (await turnsOf(first)).length === 2);
      expect((await turnsOf(first))[1]?.modelSelection.providerKind).toBe("claude");
    });
  });

  describe("nested workers", () => {
    it(`stop at ${MAX_DELEGATION_DEPTH} levels`, async () => {
      const first = await start("one", { runtime: "local" });
      const second = await start("two", { runtime: "local" }, as(first));
      const third = await start("three", { runtime: "local" }, as(second));
      await expect(start("four", { runtime: "local" }, as(third))).rejects.toThrow(
        "at most 3 levels deep",
      );
      expect(await firstPrompt(second)).toContain(
        "Only if your workflow brief explicitly permits delegation",
      );
      expect(await firstPrompt(second)).toContain(
        "`scuttle_delegate_task` (get its schema from `scuttle_tool_search`, then run it with `scuttle_tool_call`)",
      );
      expect(await firstPrompt(second)).not.toContain(DELEGATION_RULE);
      expect(await firstPrompt(third)).toContain("deepest delegation level");
    });

    it("report to the worker that started them, and the Captain hears only from that worker", async () => {
      const issue = await crew.createIssue();
      const worker = await start("builder", { issueId: issue.key });
      const scout = await start("scout", { role: "nano", runtime: "local" }, as(worker));
      expect(row(scout).parentThreadId).toBe(ThreadId.make(worker.childThreadId));
      expect(crew.workers().map((w) => w.key)).toEqual([worker.key]);

      crew.finish("builder");
      await until(async () => (await turnsOf(worker))[0]?.status === "completed");
      await Bun.sleep(60);
      expect(row(worker).status).toBe("running");
      expect(crew.issueState(issue.id)).toBe("in_progress");
      expect(await crew.wakeups()).toHaveLength(0);

      crew.finish("scout");
      await until(() => row(worker).status === "completed");
      expect((await turnsOf(worker)).map((turn) => turn.origin ?? "user")).toEqual([
        "user",
        "system",
      ]);
      await until(() => row(scout).parentNotifiedAt !== undefined);
      await until(async () => (await crew.wakeups()).length === 1);
      await Bun.sleep(60);
      expect(await crew.wakeups()).toHaveLength(1);
    });

    it("settle the waiting worker when its last scout is canceled", async () => {
      const worker = await start("builder", { runtime: "local" });
      const scout = await start("scout", { role: "nano", runtime: "local" }, as(worker));
      crew.finish("builder");
      await until(async () => (await turnsOf(worker))[0]?.status === "completed");
      await crew.run(crew.agents.cancelDelegationById(row(scout).id));
      await until(() => row(worker).status === "completed");
      expect(row(worker).resultSummary).toBe("builder report");
    });

    it("settle the waiting worker when its last scout's thread is deleted", async () => {
      const worker = await start("builder", { runtime: "local" });
      const scout = await start("scout", { role: "nano", runtime: "local" }, as(worker));
      crew.finish("builder");
      await until(async () => (await turnsOf(worker))[0]?.status === "completed");
      expect(row(worker).status).toBe("running");
      await crew.run(crew.threads.remove(ThreadId.make(scout.childThreadId)));
      await until(() => row(worker).status === "completed");
    });

    it("are canceled with the worker, which is not woken again", async () => {
      const worker = await start("builder", { runtime: "local" });
      const scout = await start("scout", { role: "nano", runtime: "local" }, as(worker));
      const inner = await start("inner", { role: "nano", runtime: "local" }, as(scout));
      await crew.run(crew.agents.cancelDelegationById(row(worker).id));
      expect([worker, scout, inner].map((w) => row(w).status)).toEqual([
        "canceled",
        "canceled",
        "canceled",
      ]);
      await Bun.sleep(60);
      expect(await turnsOf(worker)).toHaveLength(1);
      expect(listDelegationsByParentThread(crew.db, worker.childThreadId)).toHaveLength(1);
    });

    it("run on the worker's own model when their role has none, and branch from its branch", async () => {
      crew.useStack({ large: OPUS });
      const worker = await start("builder", { role: "large" });
      const helper = await start("helper", { role: "small" }, as(worker));
      expect(helper).toMatchObject({ model: OPUS.model, modelSource: "agent-default" });
      const child = readThreadById(crew.db, ThreadId.make(helper.childThreadId));
      expect(child?.worktreePath).not.toBe(worker.worktreePath);
    });
  });

  it("briefs each worker with the model stack and the crew tools", async () => {
    const worker = await start("api");
    await crew.started("api");
    const prompt = await firstPrompt(worker);
    expect(prompt).toContain("## Model Stack & Peer Collaboration");
    expect(prompt).toContain(`medium ${SONNET.model}`);
    expect(prompt).toContain(`high ${OPUS.model}`);
    expect(prompt).not.toContain("workhorse");
    expect(prompt).toContain('shareWorktreeWith: "self"');
    expect(prompt).toContain("scuttle_team_list");
    expect(prompt).toContain("scuttle_peer_message");
  });
});
