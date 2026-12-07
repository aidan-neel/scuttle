import { describe, expect, it } from "bun:test";
import { dispatchThreadOrchestrationMcpTool } from "../../src/mcp/threadOrchestrationMcpTools.ts";
import { SCUTTLE_MCP_TOOL_NAMES } from "../../src/mcp/mcpToolDefs.ts";
import { MODEL, makeOrchestrationHarness, session } from "../support/threadOrchestrationHarness.ts";

const call = (
  harness: ReturnType<typeof makeOrchestrationHarness>,
  name: string,
  args: Record<string, unknown>,
) =>
  dispatchThreadOrchestrationMcpTool(name, args, session, harness.deps) as Promise<
    Record<string, unknown>
  >;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: { verdict: { type: "string" }, score: { type: "integer" } },
  required: ["verdict"],
};

describe("thread orchestration MCP tools", () => {
  it("registers every orchestration tool in the Scuttle MCP tool list", () => {
    for (const name of [
      "scuttle_thread_launch",
      "scuttle_thread_send",
      "scuttle_thread_wait",
      "scuttle_thread_interrupt",
      "scuttle_submit_output",
      "scuttle_thread_search",
    ]) {
      expect(SCUTTLE_MCP_TOOL_NAMES).toContain(name);
    }
  });

  it("launches an idle root thread on the project's current branch with the caller's model", async () => {
    const harness = makeOrchestrationHarness();
    const result = await call(harness, "scuttle_thread_launch", { title: "Idle helper" });

    expect(result.turnId).toBeNull();
    expect(result.modelSelection).toEqual(MODEL);
    expect(harness.calls.createIdle[0]).toMatchObject({
      runtime: "local",
      branch: "feat/current",
      title: "Idle helper",
      runtimeMode: "auto-accept-edits",
    });
    expect(String(result.link)).toContain("Idle helper");
  });

  it("never launches a thread looser than the caller and keeps a worktree base", async () => {
    const harness = makeOrchestrationHarness();
    await call(harness, "scuttle_thread_launch", {
      message: "Fix the bug",
      runtimeMode: "full-access",
      workspaceStrategy: { kind: "worktree", baseRef: "origin/main", startFromOrigin: true },
    });

    expect(harness.calls.create[0]).toMatchObject({
      runtime: "worktree",
      branch: "origin/main",
      startFromOrigin: true,
      runtimeMode: "auto-accept-edits",
      prompt: "Fix the bug",
    });
  });

  it("returns the first result when a launch is retried with the same clientRequestId", async () => {
    const harness = makeOrchestrationHarness();
    const args = { message: "Run checks", clientRequestId: "launch-1" };
    const first = await call(harness, "scuttle_thread_launch", args);
    const second = await call(harness, "scuttle_thread_launch", args);

    expect(second).toEqual(first);
    expect(harness.calls.create).toHaveLength(1);
  });

  it("rejects scratch launches that also name a project", async () => {
    const harness = makeOrchestrationHarness();
    await expect(
      call(harness, "scuttle_thread_launch", { scratch: true, projectId: "project-1" }),
    ).rejects.toThrow("scratch");
  });

  it("sends with mode auto as an agent turn and reports the delivery", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target");
    const result = await call(harness, "scuttle_thread_send", {
      threadId: "target",
      message: "Go",
    });

    expect(result.delivery).toBe("started");
    expect(harness.calls.dispatch[0]).toMatchObject({
      threadId: "target",
      input: { prompt: "Go", mode: "auto" },
      origin: "agent",
    });
  });

  it("clears the provider session for freshContext and refuses it on a running thread", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target");
    harness.db
      .query(
        "UPDATE threads SET provider_session_id = 'sess-1', active_summary = 'old' WHERE id = 'target'",
      )
      .run();

    await call(harness, "scuttle_thread_send", {
      threadId: "target",
      message: "Start over",
      freshContext: true,
    });
    const row = harness.db
      .query<
        {
          provider_session_id: string | null;
          session_epoch: number;
          active_summary: string | null;
        },
        []
      >(
        "SELECT provider_session_id, session_epoch, active_summary FROM threads WHERE id = 'target'",
      )
      .get();
    expect(row).toEqual({ provider_session_id: null, session_epoch: 1, active_summary: null });

    await expect(
      call(harness, "scuttle_thread_send", {
        threadId: "target",
        message: "Again",
        freshContext: true,
      }),
    ).rejects.toThrow("restart");
  });

  it("restarts a running thread by interrupting it and queueing the new message", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target");
    harness.startRunning("target", "Old work");
    const result = await call(harness, "scuttle_thread_send", {
      threadId: "target",
      message: "New plan",
      mode: "restart",
    });

    expect(harness.calls.interrupt).toHaveLength(1);
    expect(harness.calls.dispatch[0]?.input.mode).toBe("queue");
    expect(result.delivery).toBe("restarted");
  });

  it("refuses to steer with an output schema or to target the caller's own thread", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target");
    await expect(
      call(harness, "scuttle_thread_send", {
        threadId: "target",
        message: "Report",
        mode: "steer",
        outputSchema: OUTPUT_SCHEMA,
      }),
    ).rejects.toThrow("never steer");
    await expect(
      call(harness, "scuttle_thread_send", { threadId: session.threadId, message: "Hi" }),
    ).rejects.toThrow("another thread");
  });

  it("waits for a running turn to settle and returns its final text and submitted output", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("worker");
    const sent = await call(harness, "scuttle_thread_send", {
      threadId: "worker",
      message: "Review it",
      outputSchema: OUTPUT_SCHEMA,
    });
    expect(harness.calls.dispatch[0]?.input.prompt).toContain("scuttle_submit_output");

    const workerSession = { ...session, threadId: "worker" };
    await expect(
      dispatchThreadOrchestrationMcpTool(
        "scuttle_submit_output",
        { json: '{"score":2}' },
        workerSession,
        harness.deps,
      ),
    ).rejects.toThrow("does not match");
    await dispatchThreadOrchestrationMcpTool(
      "scuttle_submit_output",
      { json: '{"verdict":"ship","score":9}' },
      workerSession,
      harness.deps,
    );

    const waiting = call(harness, "scuttle_thread_wait", { threadId: "worker", timeoutMs: 5_000 });
    harness.finishTurn("worker", String(sent.turnId), "All good.");
    const result = await waiting;

    expect(result).toMatchObject({
      timedOut: false,
      status: "idle",
      turnId: sent.turnId,
      turnStatus: "completed",
      finalText: "All good.",
      output: { verdict: "ship", score: 9 },
    });
  });

  it("reports a timeout when the thread is still running at the deadline", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("slow");
    harness.startRunning("slow", "Long job");
    const result = await call(harness, "scuttle_thread_wait", { threadId: "slow", timeoutMs: 20 });

    expect(result).toMatchObject({ timedOut: true, status: "running", turnStatus: "running" });
    expect(harness.listeners.size).toBe(0);
  });

  it("interrupts only a running thread", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("target");
    expect(await call(harness, "scuttle_thread_interrupt", { threadId: "target" })).toMatchObject({
      status: "no_active_run",
    });

    const turn = harness.startRunning("target", "Work");
    expect(await call(harness, "scuttle_thread_interrupt", { threadId: "target" })).toMatchObject({
      status: "interrupt_requested",
      turnId: turn.id,
    });
    expect(harness.calls.interrupt[0]).toEqual({ threadId: "target", turnId: turn.id });
  });

  it("rejects output from a turn that was not asked for any", async () => {
    const harness = makeOrchestrationHarness();
    harness.startRunning(session.threadId, "Plain turn");
    await expect(call(harness, "scuttle_submit_output", { json: "{}" })).rejects.toThrow(
      "No structured output",
    );
  });

  it("finds threads by title in the caller's project", async () => {
    const harness = makeOrchestrationHarness();
    harness.addThread("t-rate", { title: "Add rate limits" });
    const result = await call(harness, "scuttle_thread_search", { query: "rate limits" });
    const matches = result.matches as ReadonlyArray<Record<string, unknown>>;

    expect(matches[0]).toMatchObject({
      threadId: "t-rate",
      title: "Add rate limits",
      source: "title",
    });
  });
});
