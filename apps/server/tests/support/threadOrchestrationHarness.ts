import { Database } from "bun:sqlite";
import type {
  CreateThreadInput,
  Project,
  SendTurnInput,
  SendTurnResult,
  ServerPushEvent,
  Thread,
  ThreadStatus,
  ThreadTurn,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import type { McpSessionContext } from "../../src/mcp/McpSessionRegistry.ts";
import type { ThreadOrchestrationDeps } from "../../src/mcp/threadOrchestrationHandlers.ts";
import { insertThreadRow, readThreadById } from "../../src/services/threadStore.ts";
import { ThreadServiceError } from "../../src/services/threadServiceTypes.ts";

export const PROJECT_ID = ProjectId.make("project-1");
export const CALLER_ID = ThreadId.make("thread-caller");
export const MODEL: Thread["modelSelection"] = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-sonnet-5-5",
};
const NOW = "2026-12-07T12:00:00.000Z";

export const session: McpSessionContext = {
  threadId: CALLER_ID,
  projectId: PROJECT_ID,
  createdAt: 0,
  lastSeenAt: 0,
};

export const project: Project = {
  id: PROJECT_ID,
  name: "scuttle",
  path: "/tmp/scuttle",
  isGitRepo: true,
  isScratch: false,
  defaultBranch: "main",
  createdAt: NOW,
  updatedAt: NOW,
};

export const makeOrchestrationHarness = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.query(
    "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'scuttle', '/tmp/scuttle', 1, 'main', ?, ?)",
  ).run(PROJECT_ID, NOW, NOW);

  const listeners = new Set<(event: ServerPushEvent) => void>();
  let seq = 0;

  const addThread = (
    id: string,
    overrides: { readonly runtimeMode?: Thread["runtimeMode"]; readonly title?: string } = {},
  ): Thread =>
    insertThreadRow(db, {
      id: ThreadId.make(id),
      projectId: PROJECT_ID,
      projectName: "scuttle",
      title: overrides.title ?? `Thread ${id}`,
      runtime: "local",
      branch: "main",
      cwd: "/tmp/scuttle",
      modelSelection: MODEL,
      runtimeMode: overrides.runtimeMode ?? "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      now: NOW,
    })!;

  const publishThread = (threadId: string) => {
    const thread = readThreadById(db, threadId);
    if (!thread) return;
    for (const listener of listeners) listener({ kind: "thread.upserted", thread });
  };

  const setStatus = (threadId: string, status: ThreadStatus) => {
    db.query("UPDATE threads SET status_json = ? WHERE id = ?").run(
      JSON.stringify(status),
      threadId,
    );
    publishThread(threadId);
  };

  const addTurn = (threadId: string, prompt: string, status = "running"): ThreadTurn => {
    seq += 1;
    const turn: ThreadTurn = {
      id: TurnId.make(`turn-${seq}`),
      threadId: ThreadId.make(threadId),
      userMessage: prompt,
      assistantMessage: "",
      thinkingText: "",
      status: "running",
      startedAt: NOW,
      modelSelection: MODEL,
      activities: [],
      approvals: [],
    };
    db.query(
      `INSERT INTO turns (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, model_selection_json)
       VALUES (?, ?, ?, 'user', 0, ?, '', '', ?, ?, ?)`,
    ).run(turn.id, threadId, seq, prompt, status, NOW, JSON.stringify(MODEL));
    return turn;
  };

  const finishTurn = (threadId: string, turnId: string, text: string) => {
    db.query("UPDATE turns SET status = 'completed', assistant_message = ? WHERE id = ?").run(
      text,
      turnId,
    );
    setStatus(threadId, { kind: "idle" });
  };

  const calls = {
    create: [] as Array<CreateThreadInput>,
    createIdle: [] as Array<Record<string, unknown>>,
    dispatch: [] as Array<{ threadId: string; input: SendTurnInput; origin: string | undefined }>,
    interrupt: [] as Array<{ threadId: string; turnId: string | undefined }>,
  };

  const startRunning = (threadId: string, prompt: string) => {
    const turn = addTurn(threadId, prompt);
    setStatus(threadId, { kind: "running", startedAt: NOW, phase: "thinking" });
    return turn;
  };

  const threads: ThreadOrchestrationDeps["threads"] = {
    create: (input) =>
      Effect.sync(() => {
        calls.create.push(input);
        const thread = addThread(`launched-${calls.create.length}`, {
          title: input.title ?? "Launched",
        });
        const turn = startRunning(thread.id, input.prompt);
        return { thread: readThreadById(db, thread.id)!, turns: [turn] };
      }),
    createIdle: (input) =>
      Effect.sync(() => {
        calls.createIdle.push(input);
        return addThread(`idle-${calls.createIdle.length}`, { title: input.title });
      }),
    dispatchTurn: (threadId, input, options) =>
      Effect.sync((): SendTurnResult => {
        calls.dispatch.push({ threadId, input, origin: options?.origin });
        const thread = readThreadById(db, threadId)!;
        const busy = thread.status.kind === "running";
        if (busy && input.mode === "queue") {
          return {
            kind: "queued",
            queuedTurn: {
              id: `queued-${calls.dispatch.length}`,
              threadId,
              prompt: input.prompt,
              position: 0,
              status: "queued",
              createdAt: NOW,
              updatedAt: NOW,
            },
          };
        }
        return { kind: busy ? "steered" : "started", turn: startRunning(threadId, input.prompt) };
      }),
    interrupt: (threadId, turnId) =>
      Effect.suspend(() => {
        calls.interrupt.push({ threadId, turnId });
        if (readThreadById(db, threadId) === null) {
          return Effect.fail(new ThreadServiceError({ detail: "missing" }));
        }
        db.query(
          "UPDATE turns SET status = 'interrupted' WHERE thread_id = ? AND status = 'running'",
        ).run(threadId);
        setStatus(threadId, { kind: "idle" });
        return Effect.void;
      }),
  };

  const deps: ThreadOrchestrationDeps = {
    db,
    threads,
    projects: {
      get: () => Effect.succeed(project),
      ensureScratch: () =>
        Effect.succeed({ ...project, id: ProjectId.make("scratch"), isScratch: true }),
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    currentBranch: async () => "feat/current",
    promoteThread: async () => {
      throw new Error("promoteThread is not stubbed in this harness.");
    },
  };

  addThread(CALLER_ID, { runtimeMode: "auto-accept-edits", title: "Caller" });

  return { db, deps, calls, addThread, addTurn, finishTurn, setStatus, startRunning, listeners };
};
