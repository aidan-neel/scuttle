import { describe, expect, test } from "bun:test";
import type { ThreadDetail, ThreadTurn } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  createOptimisticTurn,
  isOptimisticTurnId,
  removeOptimisticTurn,
  upsertTurnWithOptimisticCleanup,
} from "@/lib/threadDetailReducer.ts";

const modelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-6",
};

const makeServerTurn = (id: string, userMessage: string): ThreadTurn => ({
  id: TurnId.make(id),
  threadId: ThreadId.make("thread-1"),
  userMessage,
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: "2026-11-28T00:00:00.000Z",
  modelSelection,
  activities: [],
  approvals: [],
});

describe("optimistic turns", () => {
  test("creates an optimistic turn and replaces it cleanly when the real turn arrives", () => {
    const optimistic = createOptimisticTurn({
      threadId: ThreadId.make("thread-1"),
      prompt: "fix the scroll feel",
      modelSelection,
    });
    expect(isOptimisticTurnId(optimistic.id)).toBe(true);

    const withOptimistic = upsertTurnWithOptimisticCleanup([], optimistic);
    expect(withOptimistic).toHaveLength(1);

    const serverTurn = makeServerTurn("turn-real-1", "fix the scroll feel");
    const reconciled = upsertTurnWithOptimisticCleanup(withOptimistic, serverTurn);
    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]?.id).toBe(serverTurn.id);
  });

  test("replaces only one of two pending image-only messages when a server turn arrives", () => {
    const pending = () =>
      createOptimisticTurn({
        threadId: ThreadId.make("thread-1"),
        prompt: "",
        modelSelection,
        attachments: [{ id: "att-1", kind: "image", name: "image.png" }],
      });
    const [first, second] = [pending(), pending()];
    expect(first.attachments).toHaveLength(1);
    const server = makeServerTurn("turn-real-1", "");
    const next = upsertTurnWithOptimisticCleanup([first, second], server);
    expect(next.map((turn) => turn.id)).toEqual([server.id, second.id]);
  });

  test("removes an optimistic turn cleanly if submission fails", () => {
    const optimistic = createOptimisticTurn({
      threadId: ThreadId.make("thread-1"),
      prompt: "hello",
      modelSelection,
    });
    const detail: ThreadDetail = {
      thread: {
        id: ThreadId.make("thread-1"),
        projectId: ProjectId.make("proj-1"),
        projectName: "scuttle",
        title: "Demo",
        cwd: "/tmp",
        branch: "main",
        runtime: "local",
        runtimeMode: "auto",
        interactionMode: "default",
        modelSelection,
        status: { kind: "idle" },
        createdAt: "2026-11-28T00:00:00.000Z",
        updatedAt: "2026-11-28T00:00:00.000Z",
      },
      turns: [optimistic],
    };

    const cleaned = removeOptimisticTurn(detail, optimistic.id);
    expect(cleaned.turns).toHaveLength(0);
  });
});
