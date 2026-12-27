import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  DELEGATION_WAKEUP_PROMPT,
  makeDelegationWakeup,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { AgentServiceError } from "../../src/services/agent/errors.ts";
import { listOwedWakeups } from "../../src/services/agent/owedWakeupStore.ts";
import { until } from "../support/crewHarness.ts";

const makeParentWithResult = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const now = "2026-11-29T00:00:00Z";
  const sel = '{"providerId":"claude","providerKind":"claude","model":"m"}';
  db.run(`
    INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'P', '/tmp/p', '${now}', '${now}');
    INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
    VALUES ('parent', 'p', 'P', 'Parent', 'local', 'main', '/tmp/p', 'claude', 'claude', 'm', '{"kind":"idle"}', '${now}', '${now}'),
           ('child', 'p', 'P', 'Child', 'local', 'main', '/tmp/p', 'claude', 'claude', 'm', '{"kind":"idle"}', '${now}', '${now}');
    INSERT INTO agent_delegations (id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at, completed_at)
    VALUES ('d', 'parent', 'child', 'small', 'task', 'x', 'x', '${sel}', 'completed', '${now}', '${now}');
  `);
  return db;
};

const addRunningWorker = (db: Database) =>
  db.run(
    `INSERT INTO agent_delegations (id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at)
     SELECT 'running', parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, 'running', created_at FROM agent_delegations`,
  );

const makeCoordinator = (
  db: Database,
  results: ReadonlyArray<"busy" | "blocked">,
  debounceMs = 5,
) => {
  const sent: string[] = [];
  const unreached: string[] = [];
  const fail = Effect.suspend(() => {
    const result = results[sent.length - 1] ?? "blocked";
    return Effect.fail(
      new AgentServiceError({
        reason: "rejected",
        detail:
          result === "busy" ? "This thread already has a turn running." : "Provider is disabled.",
      }),
    );
  });
  const wakeup = makeDelegationWakeup({
    db,
    sendAgentTurn: () => fail,
    sendThreadTurn: (threadId) => {
      sent.push(threadId);
      return fail;
    },
    onNoWakeup: (threadId) => unreached.push(threadId),
    debounceMs,
  });
  return { wakeup, sent, unreached };
};

const parentTurn = (status: "completed" | "failed" | "interrupted"): ThreadTurn => ({
  id: TurnId.make("turn"),
  threadId: ThreadId.make("parent"),
  origin: "system",
  userMessage: DELEGATION_WAKEUP_PROMPT,
  assistantMessage: "",
  thinkingText: "",
  status,
  startedAt: "2026-11-29T00:00:00Z",
  modelSelection: { providerId: ProviderId.make("claude"), providerKind: "claude", model: "m" },
  activities: [],
  approvals: [],
});

const startTurn = (db: Database, prompt: string) =>
  db.run(
    `INSERT INTO turns (id, thread_id, seq, origin, user_message, status, started_at, model_selection_json)
     SELECT 'turn-' || COUNT(*), 'parent', COUNT(*), 'system', ?, 'running', '2026-11-29T00:00:00Z', '{}' FROM turns`,
    [prompt],
  );

const makeDeliveringCoordinator = (db: Database, delivered: Promise<void> = Promise.resolve()) => {
  const sent: string[] = [];
  const wakeup = makeDelegationWakeup({
    db,
    sendAgentTurn: () => Effect.die("The parent is not an agent."),
    sendThreadTurn: (_threadId, { prompt }) => {
      sent.push(prompt);
      return Effect.promise(() => delivered).pipe(Effect.as(parentTurn("completed")));
    },
    onNoWakeup: () => undefined,
    debounceMs: 5,
  });
  return { wakeup, sent };
};

describe("delegation wakeup coordinator", () => {
  const parent = ThreadId.make("parent");

  it("cancels pending wakeups on dispose", async () => {
    const db = makeParentWithResult();
    const { wakeup, sent } = makeCoordinator(db, []);
    wakeup.delegationLeftActive(parent);
    wakeup.dispose();
    wakeup.delegationLeftActive(parent);
    await Bun.sleep(40);
    expect(sent).toEqual([]);
    db.close();
  });

  it("retries while the parent's last run is being released, then gives up on a real rejection", async () => {
    const db = makeParentWithResult();
    const { wakeup, sent } = makeCoordinator(db, ["busy", "busy", "blocked"]);
    wakeup.delegationLeftActive(parent);
    for (let i = 0; i < 200 && sent.length < 3; i += 1) await Bun.sleep(5);
    await Bun.sleep(40);
    expect(sent).toEqual(["parent", "parent", "parent"]);
    wakeup.dispose();
    db.close();
  });

  it("brings a pending partial wakeup forward for a blocked worker's approval", async () => {
    const db = makeParentWithResult();
    addRunningWorker(db);
    const { wakeup, sent } = makeCoordinator(db, [], 100);
    wakeup.delegationLeftActive(parent);
    const worker = readDelegationByDelegationId(db, "running")!;
    wakeup.notifyApproval(worker, {
      id: ApprovalId.make("permission"),
      threadId: worker.childThreadId,
      turnId: TurnId.make("worker-turn"),
      kind: "permission",
      title: "Run tests",
      options: [],
      status: "pending",
      createdAt: worker.createdAt,
    });
    await Bun.sleep(400);
    expect(sent).toEqual(["parent"]);
    wakeup.dispose();
    db.close();
  });

  it("brings a pending partial wakeup forward when the last worker settles", async () => {
    const db = makeParentWithResult();
    addRunningWorker(db);
    const { wakeup, sent } = makeCoordinator(db, [], 100);
    wakeup.delegationLeftActive(parent);
    await Bun.sleep(150);
    expect(sent).toEqual([]);

    db.run("UPDATE agent_delegations SET status = 'completed' WHERE id = 'running'");
    wakeup.delegationLeftActive(parent);
    await Bun.sleep(400);
    expect(sent).toEqual(["parent"]);
    wakeup.dispose();
    db.close();
  });

  it("reports an undelivered wakeup only once no other worker can wake the parent", async () => {
    const db = makeParentWithResult();
    addRunningWorker(db);
    const { wakeup, sent, unreached } = makeCoordinator(db, ["blocked", "blocked"]);
    wakeup.delegationLeftActive(parent);
    for (let i = 0; i < 200 && sent.length < 1; i += 1) await Bun.sleep(5);
    await Bun.sleep(20);
    expect(sent).toEqual(["parent"]);
    expect(unreached).toEqual([]);

    db.run("UPDATE agent_delegations SET status = 'canceled' WHERE id = 'running'");
    wakeup.delegationLeftActive(parent);
    for (let i = 0; i < 200 && sent.length < 2; i += 1) await Bun.sleep(5);
    await Bun.sleep(20);
    expect(unreached).toEqual(["parent"]);
    wakeup.dispose();
    db.close();
  });

  it("sends the final wakeup after a restart when the last worker was canceled before it", async () => {
    const db = makeParentWithResult();
    addRunningWorker(db);
    const before = makeDeliveringCoordinator(db);
    before.wakeup.delegationLeftActive(parent);
    await until(() => before.sent.length === 1);
    db.run("UPDATE agent_delegations SET parent_notified_at = created_at WHERE id = 'd'");
    before.wakeup.parentTurnSettled(parentTurn("completed"));
    db.run("UPDATE agent_delegations SET status = 'canceled' WHERE id = 'running'");
    before.wakeup.delegationLeftActive(parent);
    before.wakeup.dispose();

    const after = makeDeliveringCoordinator(db);
    after.wakeup.wakeOwedCoordinators();
    await until(() => after.sent.length === 1);
    expect([...before.sent, ...after.sent]).toEqual([
      PARTIAL_WAKEUP_PROMPT,
      DELEGATION_WAKEUP_PROMPT,
    ]);
    after.wakeup.dispose();
    db.close();
  });

  it("sends a result that arrived while a wakeup was still being sent", async () => {
    const db = makeParentWithResult();
    const gate = Promise.withResolvers<void>();
    const { wakeup, sent } = makeDeliveringCoordinator(db, gate.promise);
    wakeup.delegationLeftActive(parent);
    await until(() => sent.length === 1);
    wakeup.delegationLeftActive(parent);
    await Bun.sleep(40);
    gate.resolve();
    await Bun.sleep(10);
    wakeup.parentTurnSettled(parentTurn("failed"));
    await until(() => sent.length === 2);
    wakeup.dispose();
    db.close();
  });

  it("still sends the final wakeup when a partial one already carried the last result", async () => {
    const db = makeParentWithResult();
    addRunningWorker(db);
    const gate = Promise.withResolvers<void>();
    const { wakeup, sent } = makeDeliveringCoordinator(db, gate.promise);
    wakeup.delegationLeftActive(parent);
    await until(() => sent.length === 1);
    db.run("UPDATE agent_delegations SET status = 'completed', completed_at = created_at");
    wakeup.delegationLeftActive(parent);
    startTurn(db, PARTIAL_WAKEUP_PROMPT);
    gate.resolve();
    await Bun.sleep(40);
    db.run("UPDATE agent_delegations SET parent_notified_at = created_at");
    db.run("UPDATE turns SET status = 'completed'");
    wakeup.parentTurnSettled({ ...parentTurn("completed"), userMessage: PARTIAL_WAKEUP_PROMPT });
    await until(() => sent.length === 2);
    startTurn(db, DELEGATION_WAKEUP_PROMPT);
    db.run("UPDATE turns SET status = 'completed'");
    wakeup.parentTurnSettled(parentTurn("completed"));
    await Bun.sleep(40);
    expect(sent).toEqual([PARTIAL_WAKEUP_PROMPT, DELEGATION_WAKEUP_PROMPT]);
    expect(listOwedWakeups(db)).toEqual([]);
    wakeup.dispose();
    db.close();
  });

  it.each([
    ["no longer owed once the user stops it", { kind: "idle" }, 0],
    [
      "still owed once a message replaces it",
      { kind: "running", startedAt: "2026-11-29T00:00:00Z", phase: "thinking" },
      1,
    ],
  ] as const)("is %s", (_case, threadStatus, owed) => {
    const db = makeParentWithResult();
    const { wakeup } = makeDeliveringCoordinator(db);
    wakeup.delegationLeftActive(parent);
    db.run("UPDATE threads SET status_json = ? WHERE id = 'parent'", [
      JSON.stringify(threadStatus),
    ]);
    wakeup.parentTurnSettled(parentTurn("interrupted"));
    expect(listOwedWakeups(db)).toHaveLength(owed);
    wakeup.dispose();
    db.close();
  });

  it("does nothing for a parent thread that was deleted during the debounce", async () => {
    const db = makeParentWithResult();
    const { wakeup, sent } = makeCoordinator(db, []);
    wakeup.delegationLeftActive(parent);
    db.run("DELETE FROM threads WHERE id = 'parent'");
    await Bun.sleep(40);
    expect(sent).toEqual([]);
    wakeup.dispose();
    db.close();
  });
});
