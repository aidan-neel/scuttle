import { describe, expect, test } from "bun:test";
import type {
  SendTurnInput,
  SendTurnResult,
  ServerPushEvent,
  Thread,
  ThreadTurn,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { isOptimisticTurnId } from "@/lib/threadDetailReducer.ts";
import { applySendTurnResult, sendTurnWithOptimism } from "@/lib/workspaceLoaders.ts";
import { createInitialWorkspaceState } from "@/lib/workspaceReducer.ts";
import { createWorkspaceStore } from "@/lib/workspaceStore.ts";

const modelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-opus-5-5",
};

const runningThread: Thread = {
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  title: "Demo",
  runtime: "local",
  branch: "main",
  cwd: "/workspace/scuttle",
  modelSelection,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "running", startedAt: "2026-11-28T00:00:00.000Z", phase: "working" },
  createdAt: "2026-11-28T00:00:00.000Z",
  updatedAt: "2026-11-28T00:00:00.000Z",
};

const serverTurn = (id: string, userMessage: string): ThreadTurn => ({
  id: TurnId.make(id),
  threadId: runningThread.id,
  userMessage,
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: "2026-11-28T00:00:01.000Z",
  modelSelection,
  activities: [],
  approvals: [],
});

const queuedResult = (prompt: string): SendTurnResult => ({
  kind: "queued",
  queuedTurn: {
    id: "q-1",
    threadId: runningThread.id,
    prompt,
    position: 0,
    status: "queued",
    createdAt: "2026-11-28T00:00:02.000Z",
    updatedAt: "2026-11-28T00:00:02.000Z",
  },
});

const setup = () => {
  const store = createWorkspaceStore({ ...createInitialWorkspaceState(), loading: false });
  store.dispatch({
    kind: "threadDetailLoaded",
    detail: { thread: runningThread, turns: [serverTurn("turn-active", "first ask")] },
  });
  const dispatchPush = (event: ServerPushEvent) => store.dispatch({ kind: "push", event });
  let resolveSend: ((result: SendTurnResult) => void) | undefined;
  const send = (input: SendTurnInput) =>
    sendTurnWithOptimism({
      store,
      threadId: runningThread.id,
      input,
      dispatchPush,
      applyResult: (threadId, result) => applySendTurnResult(store, dispatchPush, threadId, result),
      send: () =>
        new Promise<SendTurnResult>((resolve) => {
          resolveSend = resolve;
        }),
    });
  const turns = () => store.getState().threadDetails[runningThread.id]?.turns ?? [];
  return { send, turns, dispatchPush, resolve: (result: SendTurnResult) => resolveSend?.(result) };
};

test.each(["running", "completed"] as const)(
  "a late send response preserves a %s reply pushed over WebSocket",
  async (status) => {
    const { send, turns, dispatchPush, resolve } = setup();
    dispatchPush({
      kind: "turn.upserted",
      turn: { ...serverTurn("turn-active", "first ask"), status: "completed" },
    });
    dispatchPush({
      kind: "thread.upserted",
      thread: { ...runningThread, status: { kind: "idle" } },
    });

    const turn = serverTurn("turn-next", "second ask");
    const pending = send({ prompt: turn.userMessage });
    dispatchPush({ kind: "turn.upserted", turn });
    dispatchPush({
      kind: "turn.delta",
      threadId: turn.threadId,
      turnId: turn.id,
      channel: "assistant",
      delta: "second reply",
    });
    if (status === "completed") {
      dispatchPush({
        kind: "turn.upserted",
        turn: { ...turn, status, assistantMessage: "second reply" },
      });
    }
    resolve({ kind: "started", turn });
    await pending;

    expect(turns()).toHaveLength(2);
    expect(turns()[1]).toMatchObject({ id: turn.id, status, assistantMessage: "second reply" });
  },
);

describe("sendTurnWithOptimism while a turn is running", () => {
  test("shows a steering message immediately and reconciles it with the server's new turn", async () => {
    const { send, turns, resolve } = setup();
    const pending = send({ prompt: "actually do the other thing", mode: "steer" });

    expect(turns().map((t) => t.userMessage)).toEqual(["first ask", "actually do the other thing"]);
    expect(isOptimisticTurnId(turns()[1]?.id ?? "")).toBe(true);

    resolve({ kind: "steered", turn: serverTurn("turn-steer", "actually do the other thing") });
    await pending;

    expect(turns().map((t) => t.id)).toEqual([
      TurnId.make("turn-active"),
      TurnId.make("turn-steer"),
    ]);
  });

  test("treats a message with no mode as a steer, matching the server default", async () => {
    const { send, turns, resolve } = setup();
    const pending = send({ prompt: "use the other file" });
    expect(turns().map((t) => t.userMessage)).toEqual(["first ask", "use the other file"]);
    resolve({ kind: "steered", turn: serverTurn("turn-steer", "use the other file") });
    await pending;
    expect(turns().map((t) => t.id)).toEqual([
      TurnId.make("turn-active"),
      TurnId.make("turn-steer"),
    ]);
  });

  test("does not add an optimistic turn when the message is queued", async () => {
    const { send, turns, resolve } = setup();
    const pending = send({ prompt: "later", mode: "queue" });
    expect(turns()).toHaveLength(1);
    resolve(queuedResult("later"));
    await pending;
    expect(turns()).toHaveLength(1);
  });

  test("removes the optimistic turn when the server queues a steering message", async () => {
    const { send, turns, resolve } = setup();
    const pending = send({ prompt: "thanks", mode: "steer" });
    expect(turns()).toHaveLength(2);
    resolve(queuedResult("thanks"));
    await pending;
    expect(turns().map((t) => t.id)).toEqual([TurnId.make("turn-active")]);
  });
});
