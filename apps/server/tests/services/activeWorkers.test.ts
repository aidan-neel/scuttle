import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { Agent, AgentDelegationStatus, ModelSelection } from "@scuttle/contracts";
import { AgentDelegationId, AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { insertAgentWithCaptain } from "../../src/services/agent/agentCaptainSync.ts";
import { insertDelegation } from "../../src/services/agent/agentWorkStore.ts";
import { rolloverThreadSession } from "../../src/services/threadCompaction.ts";
import { insertThreadRow, readThreadById } from "../../src/services/threadStore.ts";

const NOW = "2026-12-03T00:00:00.000Z";
const projectId = ProjectId.make("proj-1");
const leadId = ThreadId.make("lead");
const agentId = AgentId.make("agent-1");
const modelSelection: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "any-model",
};

describe("active workers in a lead's context", () => {
  let db: Database;
  beforeEach(() => {
    db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.query(
      "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?1, 'demo', '/tmp/demo', 1, 'main', ?2, ?2)",
    ).run(projectId, NOW);
    addThread(leadId);
  });
  afterEach(() => db.close());

  const addThread = (id: ThreadId) =>
    insertThreadRow(db, {
      id,
      projectId,
      projectName: "demo",
      title: id,
      runtime: "local",
      branch: "main",
      cwd: "/tmp/demo",
      modelSelection,
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      now: NOW,
    });

  const addAgent = () => {
    const agent: Agent = {
      id: agentId,
      kind: "lead",
      projectId,
      projectName: "demo",
      projectPath: "/tmp/demo",
      name: "Demo",
      purpose: "",
      primaryThreadId: leadId,
      runtime: "local",
      modelSelection,
      modelStack: {},
      instructionsMd: "",
      pinned: false,
      needsAttention: false,
      createdAt: NOW,
      updatedAt: NOW,
    };
    insertAgentWithCaptain(db, agent);
  };

  const addWorker = (
    key: string,
    options: { status?: AgentDelegationStatus; parent?: ThreadId; owned?: boolean } = {},
  ) => {
    const childThreadId = ThreadId.make(`thread-${key}`);
    addThread(childThreadId);
    insertDelegation(db, {
      id: AgentDelegationId.make(key),
      ...(options.owned === false ? {} : { agentId }),
      parentThreadId: options.parent ?? leadId,
      childThreadId,
      key,
      role: "small",
      kind: "task",
      title: `Task ${key}`,
      brief: "x",
      modelSelection,
      starting: false,
      status: options.status ?? "running",
      bounceCount: 0,
      maxBounces: 3,
      createdAt: NOW,
    });
    return childThreadId;
  };

  const nextPrompt = () =>
    wrapPromptForThread({
      db,
      thread: readThreadById(db, leadId)!,
      userPrompt: "status?",
      apiBaseUrl: "http://127.0.0.1:4310",
    }).prompt;

  it("lists queued, running, remote and helper workers by key and title", () => {
    addAgent();
    addWorker("D-1", { status: "queued" });
    const lead = addWorker("D-2");
    addWorker("D-3", { parent: lead });
    addWorker("D-4");
    db.run(
      "UPDATE agent_delegations SET environment_id = 'env_b', environment_name = 'homeserver', remote_thread_id = 'r', remote_delegation_id = 'r' WHERE id = 'D-4'",
    );
    addWorker("D-5", { status: "canceled" });

    const prompt = nextPrompt();
    expect(prompt).toContain("Running delegations: 3\n");
    expect(prompt).toContain("- [queued] [D-1](scuttle-thread://thread-D-1) Task D-1\n");
    expect(prompt).toContain("- [running] [D-2](scuttle-thread://thread-D-2) Task D-2\n");
    expect(prompt).toContain("Task D-3 (helper of D-2)\n");
    expect(prompt).toContain("Task D-4 on homeserver\n");
    expect(prompt).not.toContain("- [canceled] [D-5](scuttle-thread://thread-D-5) Task D-5 on");
  });

  it("lists a plain thread's active workers", () => {
    addWorker("D-1", { owned: false });

    expect(nextPrompt()).toContain(
      "Active child delegations: 1\nAlready queued or running, so do not start another worker for the same work:\n- [running] [D-1]",
    );
  });

  it("names a remote start the restart left unconfirmed", () => {
    addAgent();
    const request = {
      requestId: "r1",
      parentThreadId: leadId,
      title: "Check the server",
      environment: { id: "env_b", name: "homeserver" },
      origin: "remote",
    };
    db.query(
      "INSERT INTO remote_requests (request_id, kind, environment_id, source_thread_id, payload_json, created_at) VALUES ('r1', 'delegate', 'env_b', ?, ?, ?)",
    ).run(leadId, JSON.stringify(request), NOW);

    expect(nextPrompt()).toContain("- [unconfirmed] Check the server on homeserver (no key yet)\n");
  });

  it("builds a handoff's worker list when its session starts, without cutting any", () => {
    addAgent();
    addWorker("OLD-1");
    rolloverThreadSession({ db, thread: readThreadById(db, leadId)!, forceSummary: true });
    db.run("UPDATE agent_delegations SET status = 'canceled', parent_notified_at = 'x'");
    const keys = Array.from({ length: 35 }, (_, index) => `NEW-${index + 1}`);
    for (const key of keys) addWorker(key);

    const handoff = nextPrompt().split("</scuttle_session_handoff>")[0]!;
    const sections = handoff.split("## Active & Unnotified Delegations");
    expect(sections).toHaveLength(2);
    for (const key of keys) expect(sections[1]).toContain(`- [running] [${key}](`);
    expect(handoff).not.toContain("OLD-1");
  });
});
