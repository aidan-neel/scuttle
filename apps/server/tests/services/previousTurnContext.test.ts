import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { Agent, ModelSelection, Thread } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import { insertThreadRow, updateThreadContextHash } from "../../src/services/threadStore.ts";
import { DEFAULT_CREW_LIMITS } from "../../src/serverLimits.ts";

const NOW = "2026-12-03T00:00:00.000Z";
const API = "http://127.0.0.1:4310";
const TAG = "<scuttle_previous_turn_interrupted>";
const PLACEHOLDER = '"No response requested." reply in your history was added by the interruption';

const modelSelection: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "any-model",
};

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
    crewLimits: DEFAULT_CREW_LIMITS,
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
      crewLimits: DEFAULT_CREW_LIMITS,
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

  it("adds nothing after a turn that completed", () => {
    const { db, thread } = setup({ bot: true });
    const wrapped = wrapNextTurn(db, thread)({ status: "completed", assistant: "All done." });
    expect(wrapped.prompt).toBe("status?");
    expect(wrapped.freshSessionPrompt).not.toContain(TAG);
    db.close();
  });
});
