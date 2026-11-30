import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { makeDelegationWakeup } from "../../src/services/agent/agentDelegationWakeup.ts";
import { AgentServiceError } from "../../src/services/agent/errors.ts";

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
