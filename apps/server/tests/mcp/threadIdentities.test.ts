import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  AgentIssueId,
  ProviderId,
  ThreadId,
} from "@scuttle/shared/ids";
import {
  describeThreadOwner,
  listThreadIdentities,
  withTaskIdentity,
} from "../../src/mcp/delegationRows.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { insertDelegation } from "../../src/services/agent/agentWorkStore.ts";

const NOW = "2026-12-13T00:00:00.000Z";
const MODEL_SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude-default"),
  providerKind: "claude",
  model: "sonnet",
};

const insertThread = (db: Database, id: string, title: string): void => {
  db.query(
    `INSERT INTO threads
       (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
     VALUES (?, 'project-1', 'Scuttle', ?, 'local', 'main', '/tmp/scuttle', 'claude-default', 'claude', 'sonnet', '{"kind":"idle"}', ?, ?)`,
  ).run(id, title, NOW, NOW);
};

const seed = (): Database => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('project-1', 'Scuttle', '/tmp/scuttle', ?, ?)",
  ).run(NOW, NOW);
  insertThread(db, "thread-plain", "Plain thread");
  insertThread(db, "thread-worker", "Worker thread");
  insertThread(db, "thread-agent", "Agent thread");
  db.query(
    `INSERT INTO agents
       (id, project_id, name, purpose, primary_thread_id, model_selection_json, created_at, updated_at)
     VALUES ('agent-1', 'project-1', 'Bot', '', 'thread-agent', ?, ?, ?)`,
  ).run(JSON.stringify(MODEL_SELECTION), NOW, NOW);
  db.query(
    `INSERT INTO agent_issues (id, agent_id, key, title, created_at, updated_at)
     VALUES ('issue-1', 'agent-1', 'LINK-3', 'Delegated issue', ?, ?)`,
  ).run(NOW, NOW);
  insertDelegation(db, {
    id: AgentDelegationId.make("delegation-1"),
    agentId: AgentId.make("agent-1"),
    parentThreadId: ThreadId.make("thread-agent"),
    childThreadId: ThreadId.make("thread-worker"),
    key: "LINK-1",
    role: "worker",
    kind: "task",
    title: "Delegated title",
    brief: "Do the work",
    modelSelection: MODEL_SELECTION,
    status: "running",
    starting: false,
    bounceCount: 0,
    maxBounces: 1,
    issueId: AgentIssueId.make("issue-1"),
    createdAt: NOW,
  });
  return db;
};

const THREAD_IDS = ["thread-plain", "thread-worker", "thread-agent"];

describe("thread identity batching", () => {
  it("matches the per-thread helpers for every thread in one lookup", () => {
    const db = seed();
    try {
      const identities = listThreadIdentities(db, THREAD_IDS);
      expect(identities.size).toBe(THREAD_IDS.length);

      for (const id of THREAD_IDS) {
        const thread = { id, title: "Listed title" };
        const identity = identities.get(id);
        const named = withTaskIdentity(db, thread);
        const owner = describeThreadOwner(db, id);

        expect(named.title).toBe(identity?.delegationTitle ?? thread.title);
        expect(named.key).toBe(identity?.delegationKey);
        expect(named.issueKey).toBe(identity?.issueKey);
        expect(identity?.agentId).toBe(owner.agentId);
        expect(identity?.threadRole).toBe(owner.threadRole);
        if (owner.threadRole === "worker") {
          expect(identity?.delegationId).toBe(owner.delegationId);
          expect(identity?.delegationStatus).toBe(owner.delegationStatus);
        }
      }
    } finally {
      db.close();
    }
  });

  it("reports worker, agent-primary, and plain ownership from the same lookup", () => {
    const db = seed();
    try {
      const identities = listThreadIdentities(db, THREAD_IDS);

      expect(identities.get("thread-worker")).toEqual({
        delegationId: "delegation-1",
        delegationStatus: "running",
        delegationTitle: "Delegated title",
        delegationKey: "LINK-1",
        issueKey: "LINK-3",
        agentId: "agent-1",
        threadRole: "worker",
      });
      expect(identities.get("thread-agent")).toMatchObject({
        agentId: "agent-1",
        threadRole: "agent-primary",
      });
      expect(identities.get("thread-plain")).toMatchObject({
        agentId: null,
        threadRole: "thread",
      });
    } finally {
      db.close();
    }
  });
});
