import { Database } from "bun:sqlite";
import type { Agent, ModelSelection, ProviderKind } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { defaultInstructionsMd } from "../../src/services/agent/agentPrompts.ts";
import { insertAgentWithCaptain } from "../../src/services/agent/agentCaptainSync.ts";
import type { RepoContextSnapshot } from "../../src/services/contextScan/snapshot.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";

const NOW = "2026-12-09T00:00:00.000Z";
const API = "http://127.0.0.1:4310";

export const setup = (kind: ProviderKind, options?: { readonly plain?: boolean }) => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const projectId = ProjectId.make("proj-1");
  const threadId = ThreadId.make("thread-1");
  const modelSelection: ModelSelection = {
    providerId: ProviderId.make(kind),
    providerKind: kind,
    model: "any-model",
  };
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
  const agent: Agent = {
    id: AgentId.make("agent-1"),
    kind: "lead",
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
  if (options?.plain !== true) insertAgentWithCaptain(db, agent);
  db.prepare(
    "INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json) VALUES ('turn-1', ?, 1, 'hey', 'Hi.', 'completed', ?, ?, '{}')",
  ).run(threadId, NOW, NOW);
  return { db, thread, kind };
};

export const wrap = (
  env: ReturnType<typeof setup>,
  repoContextScan: RepoContextSnapshot | undefined,
  options?: {
    readonly resumed?: boolean;
    readonly userPrompt?: string;
    readonly skillsRoot?: string;
  },
) =>
  wrapPromptForThread({
    db: env.db,
    thread: options?.resumed ? { ...env.thread, providerSessionId: "session-1" } : env.thread,
    userPrompt: options?.userPrompt ?? "hey",
    apiBaseUrl: API,
    providerKind: env.kind,
    repoContextScan,
    ...(options?.skillsRoot === undefined ? {} : { skillsRoot: options.skillsRoot }),
  });
