import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type {
  Agent,
  AgentDelegation,
  AgentMemory,
  ModelSelection,
  ProviderKind,
  Thread,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  AgentMemoryId,
  ProjectId,
  ProviderId,
  ThreadId,
} from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { insertMemory } from "../../src/services/agent/agentMemoryStore.ts";
import { insertAgentWithCaptain } from "../../src/services/agent/agentCaptainSync.ts";
import { insertDelegation } from "../../src/services/agent/agentWorkStore.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";

const NOW = "2026-12-07T00:00:00.000Z";
const API = "http://127.0.0.1:4310";
const projectId = ProjectId.make("proj-cache");
const leadThreadId = ThreadId.make("thread-lead");
const workerThreadId = ThreadId.make("thread-worker");
const agentId = AgentId.make("agent-cache");

const selection = (kind: ProviderKind): ModelSelection => ({
  providerId: ProviderId.make(kind),
  providerKind: kind,
  model: "any-model",
});

const insertThread = (db: Database, id: ThreadId, kind: ProviderKind): Thread =>
  insertThreadRow(db, {
    id,
    projectId,
    projectName: "cache",
    title: id,
    runtime: "local",
    branch: "main",
    cwd: "/tmp/cache",
    modelSelection: selection(kind),
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    now: NOW,
  })!;

const setup = (kind: ProviderKind) => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.prepare(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'cache', '/tmp/cache', 1, 'main', ?, ?)",
  ).run(projectId, NOW, NOW);
  const lead = insertThread(db, leadThreadId, kind);
  const worker = insertThread(db, workerThreadId, kind);
  const agent: Agent = {
    id: agentId,
    kind: "lead",
    projectId,
    projectName: "cache",
    projectPath: "/tmp/cache",
    name: "Cacher",
    purpose: "Keep the prefix cache warm",
    primaryThreadId: leadThreadId,
    runtime: "local",
    modelSelection: selection(kind),
    modelStack: {},
    instructionsMd: "Stay focused.",
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
  insertAgentWithCaptain(db, agent);
  return { db, lead, worker };
};

const memory = (id: string, title: string, content: string, pinned: boolean): AgentMemory => ({
  id: AgentMemoryId.make(id),
  agentId,
  category: "decision",
  title,
  content,
  pinned,
  source: "user",
  createdAt: NOW,
  updatedAt: NOW,
});

const delegation = (status: AgentDelegation["status"]): AgentDelegation => ({
  id: AgentDelegationId.make("del-1"),
  agentId,
  parentThreadId: leadThreadId,
  childThreadId: workerThreadId,
  key: "CA-1",
  role: "medium",
  kind: "task",
  title: "Audit the cache",
  brief: "Find prefix busts",
  modelSelection: selection("claude"),
  status,
  starting: false,
  bounceCount: 0,
  maxBounces: 2,
  createdAt: NOW,
});

const completeTurn = (db: Database, threadId: ThreadId, seq: number) =>
  db
    .prepare(
      "INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json) VALUES (?, ?, ?, 'msg', 'Done.', 'completed', ?, ?, '{}')",
    )
    .run(`${threadId}-turn-${seq}`, threadId, seq, NOW, NOW);

const wrap = (db: Database, thread: Thread, message: string) => {
  const wrapped = wrapPromptForThread({
    db,
    thread,
    userPrompt: message,
    userMessage: message,
    apiBaseUrl: API,
  });
  if (wrapped.pendingEffects.contextHash !== undefined) {
    updateThreadContextHash(db, thread.id, wrapped.pendingEffects.contextHash, 0);
  }
  return wrapped;
};

describe("static system prompt across a session", () => {
  it("keeps the Antigravity lead's system prompt byte-identical while every volatile input changes", () => {
    const { db, lead } = setup("antigravity");
    insertMemory(db, memory("mem-pin-1", "Lint rule", "Run oxlint before commit.", true));

    const turn1 = wrap(db, lead, "Start the audit");
    completeTurn(db, leadThreadId, 1);

    insertDelegation(db, delegation("running"));
    insertMemory(db, memory("mem-router", "Router choice", "Use TanStack Router.", false));
    const turn2 = wrap(
      db,
      { ...lead, branch: "feature/cache", providerSessionId: "sess-1" },
      "Which router does the web app use?",
    );
    completeTurn(db, leadThreadId, 2);

    db.prepare(
      "UPDATE agent_delegations SET status = 'completed', result_summary = 'Found 2 busts', completed_at = ? WHERE id = 'del-1'",
    ).run(NOW);
    insertMemory(db, memory("mem-pin-2", "Cache rule", "Never put timestamps in prompts.", true));
    insertMemory(db, memory("mem-bench", "Bench rule", "Run benchmarks serially.", false));
    const turn3 = wrap(
      db,
      { ...lead, branch: "fix/cache-bust", providerSessionId: "sess-1" },
      "How should benchmarks run?",
    );

    expect(turn1.systemPromptAppend).toContain("<scuttle_agent_context>");
    expect(turn2.systemPromptAppend).toBe(turn1.systemPromptAppend!);
    expect(turn3.systemPromptAppend).toBe(turn1.systemPromptAppend!);
    for (const volatile of [
      "<scuttle_checkout>",
      "<scuttle_agent_delta",
      "<scuttle_matched_memories>",
      "<scuttle_pinned_invariants>",
      "Lint rule",
      "main",
    ]) {
      expect(turn1.systemPromptAppend).not.toContain(volatile);
    }

    expect(turn1.prompt).toContain("`main`");
    expect(turn1.prompt).toContain("Lint rule");
    expect(turn2.prompt).toContain("`feature/cache`");
    expect(turn2.prompt).toContain("Running delegations: 1");
    expect(turn2.prompt).toContain("Use TanStack Router.");
    expect(turn3.prompt).toContain("`fix/cache-bust`");
    expect(turn3.prompt).toContain("Newly settled delegations:");
    expect(turn3.prompt).toContain("Found 2 busts");
    expect(turn3.prompt).toContain("Never put timestamps in prompts.");
    expect(turn3.prompt).toContain("Run benchmarks serially.");
    expect(turn3.prompt).toEndWith("How should benchmarks run?");
    db.close();
  });

  it("keeps the Antigravity worker's system prompt byte-identical while its thread delta changes", () => {
    const { db, worker } = setup("antigravity");
    insertDelegation(db, delegation("running"));

    const turn1 = wrap(db, worker, "Begin");
    completeTurn(db, workerThreadId, 1);
    const turn2 = wrap(db, { ...worker, providerSessionId: "sess-w" }, "Continue");

    expect(turn1.systemPromptAppend).toContain("<scuttle_delegation_context");
    expect(turn2.systemPromptAppend).toBe(turn1.systemPromptAppend!);
    expect(turn2.prompt).toBe("Continue");
    db.close();
  });

  it.each(["claude", "codex"] as const)(
    "sends %s no system prompt append, so its prefix is the unchanged history",
    (kind) => {
      const { db, lead } = setup(kind);
      const turn1 = wrap(db, lead, "Start");
      completeTurn(db, leadThreadId, 1);
      insertDelegation(db, delegation("running"));
      const turn2 = wrap(db, { ...lead, branch: "feature/x", providerSessionId: "s" }, "Next");

      expect(turn1.systemPromptAppend).toBeUndefined();
      expect(turn2.systemPromptAppend).toBeUndefined();
      expect(turn2.prompt).toContain("`feature/x`");
      expect(turn2.prompt).toContain("Running delegations: 1");
      db.close();
    },
  );
});
