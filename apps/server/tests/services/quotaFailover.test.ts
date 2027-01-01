import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type {
  ModelStackPresetId,
  ProviderSnapshot,
  ProviderUsageLimitSnapshot,
  ServerPushEvent,
  ThreadTurn,
} from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { ProviderQuotaError } from "../../src/providers/quotaError.ts";
import { buildModelStackPresets } from "../../src/services/modelStack/presets.ts";
import { writePreset } from "../../src/services/modelStack/presetStore.ts";
import { makeQuotaFailover } from "../../src/services/quotaFailover.ts";
import { noteQuotaFailure } from "../../src/services/quotaFailures.ts";
import { listQuotaHandoffs } from "../../src/services/quotaHandoffStore.ts";
import { readThreadById, readTurnsForThread } from "../../src/services/threadStore.ts";
import { accountLimits, accountSnapshot } from "../support/providerSnapshots.ts";
import {
  insertHistoryAgent,
  insertHistoryProject,
  insertHistoryThread,
  insertHistoryTurn,
  insertHistoryWorkerDelegation,
} from "../support/threadHistoryFixtures.ts";

const THREAD = ThreadId.make("thread-1");
const claude = accountSnapshot("claude", "claude");
const claudeWork = accountSnapshot("claude-work", "claude");
const codex = accountSnapshot("codex-1", "codex");

describe("quota failover", () => {
  let db: Database;
  let events: ServerPushEvent[];
  let limits: ReadonlyArray<ProviderUsageLimitSnapshot>;

  beforeEach(() => {
    db = new Database(":memory:");
    applyScuttleMigrations(db);
    insertHistoryProject(db, "project", "Demo");
    insertHistoryThread(db, {
      id: THREAD,
      projectId: "project",
      title: "Fix login",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryTurn(db, {
      id: "turn-1",
      threadId: THREAD,
      seq: 1,
      userMessage: "Fix the login redirect",
      assistantMessage: "Found the bad redirect in auth.ts.",
      startedAt: "2026-12-10T10:00:00.000Z",
    });
    events = [];
    limits = [];
  });
  afterEach(() => db.close());

  const failover = (providers: ReadonlyArray<ProviderSnapshot>, preset?: ModelStackPresetId) => {
    if (preset) {
      const found = buildModelStackPresets(providers, limits).find((entry) => entry.id === preset);
      if (found) writePreset(db, found.id, found.config);
    }
    const publishSync = (event: ServerPushEvent) => void events.push(event);
    return makeQuotaFailover({
      db,
      eventBus: {
        publishSync,
        publish: (event) => Effect.sync(() => publishSync(event)),
        subscribe: () => () => {},
      },
      providers: () => providers,
      limits: () => limits,
      isDisposed: () => false,
    });
  };
  const thread = () => {
    const found = readThreadById(db, THREAD);
    if (!found) throw new Error("The thread is gone.");
    return found;
  };
  const failedTurn = (cause: Error = new ProviderQuotaError("Usage limit reached")): ThreadTurn => {
    db.query("UPDATE turns SET status = 'failed' WHERE id = 'turn-1'").run();
    noteQuotaFailure(db, TurnId.make("turn-1"), cause);
    const turn = readTurnsForThread(db, thread()).at(-1);
    if (!turn) throw new Error("The turn is gone.");
    return turn;
  };

  it("moves a capped thread to another account and saves what it was doing", () => {
    limits = [
      accountLimits(claude, { session: 30, weekly: 100 }),
      accountLimits(codex, { session: 5, weekly: 5 }),
    ];
    const moves = failover([claude, codex], "best-quality");

    expect(moves.afterTurnFailed(THREAD, failedTurn())).toBe(true);
    expect(thread().modelSelection.providerId).toBe(codex.id);
    const [handoff] = listQuotaHandoffs(db, THREAD);
    expect(handoff).toMatchObject({
      trigger: "capped",
      relief: "vendor",
      from: { providerId: "claude" },
      to: { providerId: "codex-1" },
      window: { usedPercent: 100 },
    });
    expect(handoff?.summary).toContain("Fix the login redirect");
    expect(events.map((event) => event.kind)).toEqual(["thread.upserted", "turn.upserted"]);
    expect(readTurnsForThread(db, thread())[0]?.activities.at(-1)?.label).toBe(
      "Switched to codex-1",
    );
  });

  it("stays put without a preset, and when every other account shares the cap", () => {
    limits = [accountLimits(claude, { session: 30, weekly: 100 })];
    expect(failover([claude, codex]).afterTurnFailed(THREAD, failedTurn())).toBe(false);

    const alias = accountSnapshot("claude-alias", "claude", { homePath: "/accounts/claude" });
    const moves = failover([claude, alias], "best-quality");
    expect(moves.afterTurnFailed(THREAD, failedTurn())).toBe(false);
    expect(thread().modelSelection.providerId).toBe(claude.id);
    expect(listQuotaHandoffs(db, THREAD)).toEqual([]);
  });

  it("ignores failures that have nothing to do with quota", () => {
    const moves = failover([claude, codex], "best-quality");
    const turn = failedTurn(new Error("Connection reset"));
    expect(moves.afterTurnFailed(THREAD, turn)).toBe(false);
    expect(thread().modelSelection.providerId).toBe(claude.id);
  });

  it("acts on one failed turn once", () => {
    const moves = failover([claude, codex], "best-quality");
    const turn = failedTurn();
    expect(moves.afterTurnFailed(THREAD, turn)).toBe(true);
    expect(moves.afterTurnFailed(THREAD, turn)).toBe(false);
  });

  it("leaves before the cap only under Stretch My Quotas", () => {
    limits = [
      accountLimits(claude, { session: 91, weekly: 40 }),
      accountLimits(claudeWork, { session: 10, weekly: 15 }),
    ];
    failover([claude, claudeWork], "best-quality").afterTurnSettled(THREAD, "completed");
    expect(thread().modelSelection.providerId).toBe(claude.id);

    failover([claude, claudeWork], "stretch-quotas").afterTurnSettled(THREAD, "completed");
    expect(thread().modelSelection).toMatchObject({
      providerId: "claude-work",
      model: "claude-sonnet-5-6",
    });
    expect(listQuotaHandoffs(db, THREAD)[0]).toMatchObject({
      trigger: "approaching",
      relief: "account",
    });
  });

  it("does not hop between accounts that are both nearly full", () => {
    limits = [
      accountLimits(claude, { session: 91, weekly: 40 }),
      accountLimits(claudeWork, { session: 89, weekly: 15 }),
    ];
    failover([claude, claudeWork], "stretch-quotas").afterTurnSettled(THREAD, "completed");
    expect(thread().modelSelection.providerId).toBe(claude.id);
  });

  it("leaves delegated workers to their own fallback", () => {
    insertHistoryThread(db, {
      id: "parent",
      projectId: "project",
      title: "Lead",
      updatedAt: "2026-12-10T10:00:00.000Z",
    });
    insertHistoryAgent(db, { id: "agent", projectId: "project", primaryThreadId: "parent" });
    insertHistoryWorkerDelegation(db, {
      id: "d1",
      agentId: "agent",
      parentThreadId: "parent",
      childThreadId: THREAD,
      title: "Worker",
    });
    const moves = failover([claude, codex], "best-quality");
    expect(moves.afterTurnFailed(THREAD, failedTurn())).toBe(false);
  });
});
