import { afterEach, describe, expect, it } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import { blockedRun, disposeQueuedRun, erroredRunWithQueue } from "../support/queuedRunHarness.ts";
import { waitUntil } from "../support/wait.ts";

afterEach(() => disposeQueuedRun());

const failure = (action: Promise<unknown>) =>
  action.then(
    () => "",
    (error: unknown) => String(error),
  );

describe("Send next on a thread with no run", () => {
  it("starts the chosen message on an errored thread, then the rest in queue order", async () => {
    const run = await erroredRunWithQueue("One", "Two", "Three");
    await run.setEnabled(true);
    const result = await run.sendNext(run.queuedId("Two"));
    expect(result.kind).toBe("started");
    await waitUntil(() => run.runCount() === 4 && run.status()?.kind === "idle");
    expect(run.sentPrompts()).toEqual(["First", "Two", "One", "Three"]);
    expect(run.queued()).toEqual([]);
  });

  it("answers the promote request with the started turn", async () => {
    const run = await erroredRunWithQueue("One");
    await run.setEnabled(true);
    const response = await run.postPromote(run.queuedId("One"));
    expect(await response?.json()).toMatchObject({ kind: "started", turn: { userMessage: "One" } });
  });

  it("sends the message with its attachments, model, modes, and origin", async () => {
    const run = await blockedRun();
    await run.queue(
      {
        prompt: "Carry",
        attachments: [{ name: "notes.txt" }],
        modelSelection: {
          providerId: ProviderId.make("claude"),
          providerKind: "claude",
          model: "claude-sonnet-5-5",
        },
        runtimeMode: "approval-required",
        interactionMode: "plan",
      },
      "agent",
    );
    await run.setEnabled(false);
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    await run.setEnabled(true);
    const result = await run.sendNext(run.queuedId("Carry"));
    if (result.kind !== "started") throw new Error("Expected the message to start.");
    expect(result.turn).toMatchObject({
      userMessage: "Carry",
      attachments: [{ name: "notes.txt" }],
      modelSelection: { model: "claude-sonnet-5-5" },
      origin: "agent",
    });
    expect(run.thread()).toMatchObject({
      runtimeMode: "approval-required",
      interactionMode: "plan",
    });
  });

  it("reports a disabled provider and leaves the message at the front without retrying", async () => {
    const run = await erroredRunWithQueue("One", "Two");
    const ids = [run.queuedId("Two"), run.queuedId("One")];
    expect(await failure(run.sendNext(ids[0]!))).toContain("is disabled");
    await Bun.sleep(50);
    expect(run.items().map((item) => item.id)).toEqual(ids);
    expect(run.runCount()).toBe(1);
  });

  it("queues a new message behind the one Send next is starting", async () => {
    const run = await erroredRunWithQueue("One");
    await run.setEnabled(true);
    const release = run.holdNextPreparation();
    const before = run.preparations();
    const sending = run.sendNext(run.queuedId("One"));
    await waitUntil(() => run.preparations() > before);
    run.holdRuns();
    expect((await run.send("Newer")).kind).toBe("queued");
    release();
    expect((await sending).kind).toBe("started");
    expect(run.queued()).toEqual(["Newer"]);
    run.finishRun();
    await waitUntil(() => run.runCount() === 3 && run.status()?.kind === "idle");
    expect(run.sentPrompts()).toEqual(["First", "One", "Newer"]);
  });

  it("does not start a second run when a new message finishes preparing after it starts", async () => {
    const run = await erroredRunWithQueue("One");
    await run.setEnabled(true);
    const release = run.holdNextPreparation();
    const before = run.preparations();
    const sending = run.send("Newer");
    await waitUntil(() => run.preparations() > before);
    run.holdRuns();
    expect((await run.sendNext(run.queuedId("One"))).kind).toBe("started");
    await waitUntil(() => run.runCount() === 2);
    release();
    expect((await sending).kind).toBe("steered");
    expect(run.runCount()).toBe(2);
    run.finishRun();
    await waitUntil(() => run.runCount() === 3 && run.status()?.kind === "idle");
    expect(run.sentPrompts()).toEqual(["First", "One", "Newer"]);
  });

  it("starts a message once when Send next is pressed twice", async () => {
    const run = await erroredRunWithQueue("One");
    await run.setEnabled(true);
    run.holdRuns();
    const id = run.queuedId("One");
    const results = await Promise.allSettled([run.sendNext(id), run.sendNext(id)]);
    expect(
      results.filter((r) => r.status === "fulfilled" && r.value.kind === "started"),
    ).toHaveLength(1);
    expect(run.sentPrompts()).toEqual(["First", "One"]);
  });

  it("switches the runtime once when Send next is pressed on two messages", async () => {
    const run = await blockedRun();
    await run.send("One", "queue");
    await run.send("Two", "queue");
    await run.setRuntime("worktree");
    await run.setEnabled(false);
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    await run.setEnabled(true);
    run.holdRuns();
    const ids = [run.queuedId("One"), run.queuedId("Two")];
    const results = await Promise.all(ids.map((id) => run.sendNext(id)));
    expect(results.map((result) => result.kind).toSorted()).toEqual(["queued", "started"]);
    expect(run.status()?.kind).toBe("running");
    expect(run.thread()?.runtime).toBe("worktree");
    run.finishRun();
    await waitUntil(() => run.runCount() === 3 && run.status()?.kind === "idle");
    expect(run.queued()).toEqual([]);
  });

  it("waits behind a message the queue is already starting", async () => {
    const run = await blockedRun();
    await run.send("One", "queue");
    await run.send("Two", "queue");
    const release = run.holdNextPreparation();
    const before = run.preparations();
    run.finishRun();
    await waitUntil(() => run.preparations() > before);
    expect((await run.sendNext(run.queuedId("Two"))).kind).toBe("queued");
    release();
    await waitUntil(() => run.runCount() === 3 && run.status()?.kind === "idle");
    expect(run.sentPrompts()).toEqual(["First", "One", "Two"]);
  });
});
