import { describe, expect, it } from "bun:test";
import { makePendingMoveRig } from "../support/pendingMoveRig.ts";
import { waitUntil } from "../support/wait.ts";

describe("a waiting machine move that retries", () => {
  it("leaves the queue held when it moves on a retry after a failed turn", async () => {
    const rig = makePendingMoveRig([20]);

    const applied = rig.moves.applyAlone(rig.threadId);
    await rig.answer(1, "unavailable");
    expect((await applied).kind).toBe("retrying");
    await rig.answer(2, "moved");
    await waitUntil(() => rig.pendingMove() === undefined);
    await Bun.sleep(20);

    expect(rig.drains()).toBe(0);
    rig.moves.dispose();
  });

  it("starts the queue when it moves on a retry after a turn that ended well", async () => {
    const rig = makePendingMoveRig([20]);

    const drained = rig.drainQueue();
    await rig.answer(1, "unavailable");
    await drained;
    await rig.answer(2, "moved");
    await waitUntil(() => rig.drains() === 1);

    expect(rig.pendingMove()).toBeUndefined();
    rig.moves.dispose();
  });

  it("starts the queue on a retry once a send has asked for it after a failed turn", async () => {
    const rig = makePendingMoveRig([40]);

    const applied = rig.moves.applyAlone(rig.threadId);
    await rig.answer(1, "unavailable");
    await applied;
    const sent = rig.drainQueue();
    await rig.answer(2, "unavailable");
    await sent;
    await rig.answer(3, "moved");
    await waitUntil(() => rig.drains() === 1);

    expect(rig.pendingMove()).toBeUndefined();
    rig.moves.dispose();
  });

  it("starts the queue once when a send's early lookup after a failed turn fails late", async () => {
    const rig = makePendingMoveRig([30]);

    const applied = rig.moves.applyAlone(rig.threadId);
    await rig.answer(1, "unavailable");
    await applied;
    const sent = rig.drainQueue();
    await waitUntil(() => rig.attempts() === 2);
    await Bun.sleep(60);
    await rig.answer(2, "unavailable");
    await sent;
    await rig.answer(3, "moved");
    await waitUntil(() => rig.pendingMove() === undefined);
    await Bun.sleep(20);

    expect(rig.drains()).toBe(1);
    rig.moves.dispose();
  });

  it("keeps the move when an early lookup fails only after the last retry came due", async () => {
    const rig = makePendingMoveRig([30]);

    const turnEnd = rig.drainQueue();
    await rig.answer(1, "unavailable");
    await turnEnd;
    const sent = rig.drainQueue();
    await waitUntil(() => rig.attempts() === 2);
    await Bun.sleep(60);
    await rig.answer(2, "unavailable");
    await sent;

    expect(rig.pendingMove()).toBeDefined();
    await rig.answer(3, "moved");
    await waitUntil(() => rig.drains() === 1);
    expect(rig.statuses).toEqual([]);
    rig.moves.dispose();
  });

  it("stops trying and keeps the reason when its own last retry fails", async () => {
    const rig = makePendingMoveRig([10]);

    const turnEnd = rig.drainQueue();
    await rig.answer(1, "unavailable");
    await turnEnd;
    await rig.answer(2, "unavailable");
    await waitUntil(() => rig.statuses.length === 1);

    expect(rig.pendingMove()?.failure).toContain("Gave up after 2 tries");
    expect(rig.statuses[0]).toMatchObject({
      kind: "error",
      message: expect.stringContaining("Gave up after 2 tries"),
    });
    rig.moves.dispose();
  });

  it("keeps a held queue held when the move is cancelled after a failed turn", async () => {
    const rig = makePendingMoveRig([1_000]);

    const applied = rig.moves.applyAlone(rig.threadId);
    await rig.answer(1, "unavailable");
    await applied;
    expect((await rig.cancel()).kind).toBe("cancelled");
    await Bun.sleep(20);

    expect(rig.pendingMove()).toBeUndefined();
    expect(rig.drainRequests()).toBe(0);
    rig.moves.dispose();
  });

  it("asks for the queue when the move is cancelled after a turn that ended well", async () => {
    const rig = makePendingMoveRig([1_000]);

    const turnEnd = rig.drainQueue();
    await rig.answer(1, "unavailable");
    await turnEnd;
    expect((await rig.cancel()).kind).toBe("cancelled");
    await waitUntil(() => rig.drainRequests() === 1);

    expect(rig.pendingMove()).toBeUndefined();
    rig.moves.dispose();
  });
});
