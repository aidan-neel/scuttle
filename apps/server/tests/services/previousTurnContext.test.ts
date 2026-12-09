import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { Agent, ModelSelection, Thread } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";

const NOW = "2026-12-03T00:00:00.000Z";
const API = "http://127.0.0.1:4310";
const TAG = "<scuttle_previous_turn_interrupted>";
const PLACEHOLDER = '"No response requested." reply in your history was added by the interruption';

const modelSelection: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "any-model",
};

const CHILD = {
  id: ThreadId.make("child-1"),
  projectId: ProjectId.make("proj-1"),
  projectName: "demo",
  title: "Fix tab widths",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/demo",
  modelSelection,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
} as const;

const setup = (options: { readonly bot: boolean }) => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const projectId = ProjectId.make("proj-1");
  const threadId = ThreadId.make("thread-1");
  db.prepare(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'demo', '/tmp/demo', 1, 'main', ?, ?)",
  ).run(projectId, NOW, NOW);
  const thread = insertThreadRow(db, {
    id: threadId,
    projectId,
    projectName: "demo",
    title: "Demo",
    runtime: "local",
    branch: "main",
    cwd: "/tmp/demo",
    modelSelection,
    runtimeMode: "auto",
    interactionMode: "default",
    status: { kind: "idle" },
    now: NOW,
  })!;
  if (options.bot) {
    const agent: Agent = {
      id: AgentId.make("agent-1"),
      projectId,
      projectName: "demo",
      projectPath: "/tmp/demo",
      name: "Demo",
      purpose: "",
      primaryThreadId: threadId,
      runtime: "local",
      modelSelection,
      modelStack: {},
      instructionsMd: defaultInstructionsMd("Demo", "demo", "/tmp/demo"),
      pinned: false,
      needsAttention: false,
      createdAt: NOW,
      updatedAt: NOW,
    };
    insertAgent(db, agent);
  }
  return { db, thread };
};

const insertTurn = (
  db: Database,
  threadId: string,
  seq: number,
  turn: { readonly status: string; readonly assistant: string; readonly error?: string },
) =>
  db
    .prepare(
      "INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, error, model_selection_json) VALUES (?, ?, ?, 'explain it', ?, ?, ?, ?, ?, '{}')",
    )
    .run(`turn-${seq}`, threadId, seq, turn.assistant, turn.status, NOW, NOW, turn.error ?? null);

const wrapNextTurn = (db: Database, thread: Thread) => {
  const first = wrapPromptForThread({
    db,
    thread,
    userPrompt: "hey",
    apiBaseUrl: API,
  });
  if (first.pendingEffects.contextHash)
    updateThreadContextHash(db, thread.id, first.pendingEffects.contextHash, 0);
  insertTurn(db, thread.id, 1, { status: "completed", assistant: "Hi." });
  return (previous: Parameters<typeof insertTurn>[3]) => {
    insertTurn(db, thread.id, 2, previous);
    insertTurn(db, thread.id, 3, { status: "running", assistant: "" });
    return wrapPromptForThread({
      db,
      thread: { ...thread, providerSessionId: "session-1" },
      userPrompt: "status?",
      apiBaseUrl: API,
    });
  };
};

describe("previous turn interruption context", () => {
  it("tells a bot its last reply was cut off by a restart and shows what streamed", () => {
    const { db, thread } = setup({ bot: true });
    const streamed = `${"Intro. ".repeat(150)}and the third reason is`;
    const wrapped = wrapNextTurn(
      db,
      thread,
    )({ status: "interrupted", assistant: streamed, error: "Server restarted while running" });
    expect(wrapped.prompt).toContain(TAG);
    expect(wrapped.prompt).toContain("cut off when Scuttle restarted");
    expect(wrapped.prompt).toContain(`(${streamed.length} characters, ending where it stopped)`);
    expect(wrapped.prompt).toContain("and the third reason is\n");
    expect(wrapped.prompt).not.toContain(streamed);
    expect(wrapped.prompt).toContain(PLACEHOLDER);
    expect(wrapped.prompt.endsWith("</scuttle_previous_turn_interrupted>\n\nstatus?")).toBe(true);
    expect(wrapped.freshSessionPrompt).not.toContain(TAG);
    db.close();
  });

  it("tells a thread its last reply was stopped mid-response", () => {
    const { db, thread } = setup({ bot: false });
    const wrapped = wrapNextTurn(db, thread)({ status: "interrupted", assistant: "Half a rep" });
    expect(wrapped.prompt).toContain("stopped mid-response");
    expect(wrapped.prompt).toContain("Half a rep");
    expect(wrapped.prompt).toContain(PLACEHOLDER);
    db.close();
  });

  it("tells a bot its last turn failed and why", () => {
    const { db, thread } = setup({ bot: true });
    const wrapped = wrapNextTurn(
      db,
      thread,
    )({ status: "failed", assistant: "", error: "Turn exceeded 30 minutes" });
    expect(wrapped.prompt).toContain(TAG);
    expect(wrapped.prompt).toContain("Your previous turn failed: Turn exceeded 30 minutes.");
    expect(wrapped.prompt).toContain("Nothing from it reached the user.");
    db.close();
  });

  it("tells a bot which workers it started and which steps finished before the stop", () => {
    const { db, thread } = setup({ bot: true });
    const next = wrapNextTurn(db, thread);
    insertThreadRow(db, { ...CHILD, now: NOW });
    db.prepare(
      `INSERT INTO agent_delegations (id, parent_thread_id, child_thread_id, key, role, kind, title, brief, model_selection_json, status, created_at)
       VALUES ('d-1', ?, 'child-1', 'DEMO-4', 'design', 'task', 'Fix tab widths', 'x', '{}', 'running', ?)`,
    ).run(thread.id, NOW);
    db.prepare(
      `INSERT INTO activities (id, turn_id, thread_id, seq, kind, label, active_label, status, started_at)
       VALUES ('a-1', 'turn-2', ?, 1, 'tool', 'Delegated Fix tab widths', 'Delegating', 'completed', ?),
              ('a-2', 'turn-2', ?, 2, 'thinking', 'Thought', 'Thinking', 'completed', ?),
              ('a-3', 'turn-2', ?, 3, 'tool', 'Messaging worker', 'Messaging', 'running', ?)`,
    ).run(thread.id, NOW, thread.id, NOW, thread.id, NOW);
    const wrapped = next({ status: "interrupted", assistant: "I'm going to steer [SCUT" });
    expect(wrapped.prompt).toContain("the user has not seen a report of it");
    expect(wrapped.prompt).toContain(
      "- Started [DEMO-4](scuttle-thread://child-1) Fix tab widths on the design role.",
    );
    expect(wrapped.prompt).toContain("Steps that finished:\n- Delegated Fix tab widths\nOpen");
    expect(wrapped.prompt).not.toContain("Thought");
    expect(wrapped.prompt).not.toContain("Messaging worker");
    expect(wrapped.prompt).toContain("name each worker above with its link");
    db.close();
  });

  it("leaves out the done-work report when the stopped turn did nothing", () => {
    const { db, thread } = setup({ bot: true });
    const wrapped = wrapNextTurn(db, thread)({ status: "interrupted", assistant: "Half" });
    expect(wrapped.prompt).not.toContain("the user has not seen a report of it");
    db.close();
  });

  it("adds nothing after a turn that completed", () => {
    const { db, thread } = setup({ bot: true });
    const wrapped = wrapNextTurn(db, thread)({ status: "completed", assistant: "All done." });
    expect(wrapped.prompt).toBe("status?");
    expect(wrapped.freshSessionPrompt).not.toContain(TAG);
    db.close();
  });
});
