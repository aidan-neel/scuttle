import { describe, expect, it } from "bun:test";
import type { SendTurnInput, ServerPushEvent, Thread } from "@scuttle/contracts";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { makeThreadTriage, planThreadOrganize } from "../../src/services/threadTriage.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { makeOrchestrationHarness } from "../support/threadOrchestrationHarness.ts";

const NOW = new Date("2026-12-07T12:00:00.000Z");
const LATER = "2026-12-08T09:00:00.000Z";

const makeTriage = (now = () => NOW) => {
  const harness = makeOrchestrationHarness();
  const events: Array<ServerPushEvent> = [];
  const settles: Array<[string, boolean]> = [];
  const dispatched: Array<{ threadId: string; input: SendTurnInput; origin?: string }> = [];
  const triage = makeThreadTriage({
    db: harness.db,
    eventBus: { publishSync: (event) => events.push(event) },
    threads: {
      settle: (threadId, settled) =>
        Effect.sync(() => {
          settles.push([threadId, settled]);
          harness.db
            .query("UPDATE threads SET settled_at = ? WHERE id = ?")
            .run(settled ? NOW.toISOString() : null, threadId);
          return readThreadById(harness.db, threadId)!;
        }),
      dispatchTurn: (threadId, input, options) =>
        Effect.sync(() => {
          dispatched.push({
            threadId,
            input,
            ...(options?.origin ? { origin: options.origin } : {}),
          });
          return { kind: "started" as const, turn: harness.addTurn(threadId, input.prompt) };
        }),
    },
    now,
  });
  harness.addThread("t1");
  const organize = (input: Parameters<typeof triage.organize>[1]) =>
    Effect.runPromise(triage.organize(ThreadId.make("t1"), input));
  return { harness, triage, organize, events, settles, dispatched };
};

describe("planThreadOrganize", () => {
  const thread = (overrides: Partial<Thread> = {}): Thread => ({
    ...readThreadById(makeOrchestrationHarness().db, "thread-caller")!,
    ...overrides,
  });

  it("pins and clears a snooze, an archive, and a settle", () => {
    const plan = planThreadOrganize(
      thread({ snoozedUntil: LATER, archivedAt: LATER, settledAt: LATER }),
      { action: "pin" },
      NOW,
    );
    expect(plan).toEqual({
      kind: "apply",
      patch: {
        pinned_at: NOW.toISOString(),
        archived_at: null,
        snoozed_until: null,
        snooze_wake_message: null,
      },
      settle: false,
    });
  });

  it("rejects a snooze in the past or while the thread waits on an approval", () => {
    expect(
      planThreadOrganize(thread(), { action: "snooze", snoozedUntil: "2026-12-07T11:00:00Z" }, NOW)
        .kind,
    ).toBe("invalid");
    const waiting = thread({ status: { kind: "needs-input", approvalId: ApprovalId.make("a1") } });
    expect(planThreadOrganize(waiting, { action: "snooze", snoozedUntil: LATER }, NOW).kind).toBe(
      "invalid",
    );
  });
});

describe("ThreadTriage", () => {
  it("adds the triage columns idempotently", () => {
    const { harness } = makeTriage();
    applyScuttleMigrations(harness.db);
    const columns = harness.db
      .query<{ name: string }, []>("PRAGMA table_info(threads)")
      .all()
      .map((column) => column.name);
    expect(columns).toEqual(
      expect.arrayContaining(["pinned_at", "snoozed_until", "archived_at", "unread_at"]),
    );
  });

  it("pins, marks unread, and archives a thread and publishes each change", async () => {
    const { organize, events } = makeTriage();

    expect((await organize({ action: "pin" })).pinnedAt).toBe(NOW.toISOString());
    expect((await organize({ action: "mark_unread" })).unreadAt).toBe(NOW.toISOString());
    const archived = await organize({ action: "archive" });

    expect(archived.archivedAt).toBe(NOW.toISOString());
    expect((await organize({ action: "unarchive" })).archivedAt).toBeUndefined();
    expect((await organize({ action: "mark_read" })).unreadAt).toBeUndefined();
    expect(events.filter((event) => event.kind === "thread.upserted")).toHaveLength(5);
  });

  it("settles and unsettles through the thread service", async () => {
    const { organize, settles } = makeTriage();
    expect((await organize({ action: "settle" })).settledAt).toBe(NOW.toISOString());
    await organize({ action: "pin" });
    expect(settles).toEqual([
      ["t1", true],
      ["t1", false],
    ]);
  });

  it("wakes a due snooze, marks it unread, and sends its wake message", async () => {
    let now = NOW;
    const { organize, triage, dispatched } = makeTriage(() => now);
    await organize({ action: "snooze", snoozedUntil: LATER, wakeMessage: "Check CI again" });

    expect(await Effect.runPromise(triage.wakeDue())).toEqual([]);
    now = new Date(LATER);
    expect(await Effect.runPromise(triage.wakeDue())).toEqual([ThreadId.make("t1")]);
    expect(dispatched).toEqual([
      { threadId: "t1", input: { prompt: "Check CI again", mode: "auto" }, origin: "system" },
    ]);
  });

  it("clears the snooze and marks the thread unread when it wakes", async () => {
    let now = NOW;
    const { organize, triage, harness } = makeTriage(() => now);
    await organize({ action: "snooze", snoozedUntil: LATER });
    now = new Date("2026-12-09T00:00:00.000Z");
    await Effect.runPromise(triage.wakeDue());

    const thread = readThreadById(harness.db, "t1")!;
    expect(thread.snoozedUntil).toBeUndefined();
    expect(thread.unreadAt).toBe(now.toISOString());
  });

  it("fails with not-found for an unknown thread", async () => {
    const { triage } = makeTriage();
    await expect(
      Effect.runPromise(triage.organize(ThreadId.make("missing"), { action: "pin" })),
    ).rejects.toThrow("was not found");
  });
});
