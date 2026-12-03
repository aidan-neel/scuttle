import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { until } from "../support/crewHarness.ts";
import { makeQueueHarness, type QueueHarness } from "../support/queueHarness.ts";
import { failStatusWrites } from "../support/statusWrites.ts";

describe("a turn whose start fails", () => {
  let env: QueueHarness;
  let runs: Array<{ readonly input: HarnessTurnInput; readonly finish: () => void }>;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  beforeEach(async () => {
    env = await makeQueueHarness();
    runs = [];
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      (input) =>
        new Promise<HarnessTurnResult>((resolve) => {
          runs.push({ input, finish: () => resolve({ finalText: "Ok." }) });
          input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
        }),
    );
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  const send = (prompt: string, mode: "steer" | "queue" = "steer") =>
    env.run(env.threads.dispatchTurn(env.thread.id, { prompt, mode }));
  const startFirst = async () => {
    await send("first");
    await until(() => runs.length === 1);
  };
  const turns = async () =>
    (await env.turns()).map(({ userMessage, status }) => ({ userMessage, status }));

  it("leaves a queued message in the queue and no turn behind", async () => {
    await startFirst();
    await send("next", "queue");
    const allowStatusWrites = failStatusWrites(env.db, "running");
    runs[0]?.finish();
    await until(() => env.status()?.kind === "error");
    expect(env.status()).toMatchObject({ message: expect.stringContaining("disk I/O error") });
    expect(await turns()).toEqual([{ userMessage: "first", status: "completed" }]);

    allowStatusWrites();
    const [item] = env.queued();
    expect((await env.post(`/api/threads/${env.thread.id}/queue/${item?.id}/promote`))?.ok).toBe(
      true,
    );
    await until(() => runs.length === 2);
    runs[1]?.finish();
    await until(() => env.status()?.kind === "idle");
    expect(await turns()).toEqual([
      { userMessage: "first", status: "completed" },
      { userMessage: "next", status: "completed" },
    ]);
  });

  it("keeps the running turn when the message was to steer it", async () => {
    await startFirst();
    failStatusWrites(env.db, "running");
    await expect(send("steer")).rejects.toMatchObject({
      _tag: "ThreadServiceError",
      detail: expect.stringContaining("disk I/O error"),
    });
    expect(runs[0]?.input.signal.aborted).toBe(false);
    expect(await turns()).toEqual([{ userMessage: "first", status: "running" }]);
  });

  it("keeps the running turn and the queued message when that message was sent now", async () => {
    await startFirst();
    await send("next", "queue");
    failStatusWrites(env.db, "running");
    const [item] = env.queued();
    const response = await env.post(`/api/threads/${env.thread.id}/queue/${item?.id}/promote`);
    expect(await response?.json()).toMatchObject({
      error: expect.stringContaining("disk I/O error"),
    });
    expect(runs[0]?.input.signal.aborted).toBe(false);
    expect(env.queued()).toEqual([{ id: item?.id ?? "", prompt: "next" }]);
    expect(await turns()).toEqual([{ userMessage: "first", status: "running" }]);
  });

  it("reports a typed error when the thread was idle", async () => {
    failStatusWrites(env.db, "running");
    await expect(send("first")).rejects.toMatchObject({
      _tag: "ThreadServiceError",
      detail: expect.stringContaining("disk I/O error"),
    });
    expect(await turns()).toEqual([]);
  });

  it("reports why on a thread it was to open", async () => {
    failStatusWrites(env.db, "running");
    const { projectId, modelSelection } = env.thread;
    const create = env.run(
      env.threads.create({
        projectId,
        prompt: "Open",
        runtime: "local",
        branch: "main",
        modelSelection,
      }),
    );
    await expect(create).rejects.toMatchObject({
      _tag: "ThreadServiceError",
      detail: expect.stringContaining("disk I/O error"),
    });
    const opened = (await env.run(env.threads.list())).find(({ id }) => id !== env.thread.id);
    expect(opened?.status).toMatchObject({
      kind: "error",
      message: expect.stringContaining("disk I/O error"),
    });
  });

  it("does not crash the server when the failure cannot be recorded either", async () => {
    await startFirst();
    await send("next", "queue");
    failStatusWrites(env.db, "running", "error");
    runs[0]?.finish();
    await until(() => env.status()?.kind === "idle");
    await Bun.sleep(50);
    expect(env.queued().map((item) => item.prompt)).toEqual(["next"]);
  });
});
