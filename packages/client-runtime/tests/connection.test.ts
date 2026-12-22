import { describe, expect, test } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ScheduledTaskId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { parseServerRpcMessage, resolveWebSocketUrl } from "../src/connection.ts";
import { createWsSupervisor, decodeServerPushEvent } from "../src/wsClient.ts";

describe("client-runtime connection helpers", () => {
  const modelSelection = { providerId: "claude", providerKind: "claude", model: "claude-opus-5-5" };
  const usage = {
    inputTokens: 1200,
    outputTokens: 300,
    contextBreakdown: {
      system: 10,
      tools: 4,
      rules: 1,
      skills: 1,
      mcp: 3,
      environment: 1,
      conversation: 2,
    },
  };

  test("accepts turn updates from machines with legacy context breakdowns", () => {
    const turn = {
      id: "turn-1",
      threadId: "thread-1",
      origin: "system",
      userMessage: "Setup",
      assistantMessage: "",
      thinkingText: "",
      status: "running",
      startedAt: "2026-11-25T00:00:00Z",
      modelSelection,
      activities: [],
      approvals: [],
      usage,
    };
    expect(decodeServerPushEvent({ kind: "turn.upserted", turn })).not.toBeNull();
  });

  test("accepts thread updates from machines with legacy context breakdowns", () => {
    const thread = {
      id: "thread-1",
      projectId: "proj-1",
      projectName: "scuttle",
      title: "Scuttle",
      runtime: "local",
      branch: "main",
      cwd: "/repo",
      modelSelection,
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      sessionEpoch: 1,
      lastUsage: usage,
      createdAt: "2026-11-25T00:00:00Z",
      updatedAt: "2026-11-25T00:00:00Z",
    };
    expect(decodeServerPushEvent({ kind: "thread.upserted", thread })).not.toBeNull();
  });

  test("derives ws URL from explicit http base URL", () => {
    expect(resolveWebSocketUrl("http://127.0.0.1:4310")).toBe("ws://127.0.0.1:4310/ws");
    expect(resolveWebSocketUrl("https://scuttle.example/app")).toBe("wss://scuttle.example/ws");
  });

  test("decodes valid pong RPC responses", async () => {
    const result = await Effect.runPromise(
      parseServerRpcMessage(
        JSON.stringify({
          kind: "pong",
          id: "req-1",
          serverTime: "2026-11-25T10:00:00.000Z",
        }),
      ),
    );
    expect(result.kind).toBe("pong");
    if (result.kind === "pong") {
      expect(result.id).toBe("req-1");
    }
  });

  test("fast-decodes valid turn.delta events and rejects malformed or non-push messages", () => {
    const valid = decodeServerPushEvent({
      kind: "turn.delta",
      threadId: "thread-1",
      turnId: "turn-1",
      channel: "assistant",
      delta: "hello",
      offset: 5,
    });
    expect(valid).toEqual({
      kind: "turn.delta",
      threadId: ThreadId.make("thread-1"),
      turnId: TurnId.make("turn-1"),
      channel: "assistant",
      delta: "hello",
      offset: 5,
    });

    expect(
      decodeServerPushEvent({
        kind: "turn.delta",
        threadId: "",
        turnId: "turn-1",
        channel: "assistant",
        delta: "hello",
      }),
    ).toBeNull();

    expect(
      decodeServerPushEvent({
        kind: "pong",
        id: "req-1",
        serverTime: "2026-11-25T10:00:00.000Z",
      }),
    ).toBeNull();
  });

  test("decodes hot push kinds with their own decoders", () => {
    const activity = decodeServerPushEvent({
      kind: "turn.activity",
      activity: {
        id: "activity-1",
        turnId: "turn-1",
        threadId: "thread-1",
        kind: "command",
        label: "Ran tests",
        activeLabel: "Running tests",
        status: "running",
        startedAt: "2026-11-25T10:00:00.000Z",
      },
    });
    expect(activity?.kind).toBe("turn.activity");

    expect(decodeServerPushEvent({ kind: "turn.activity", activity: {} })).toBeNull();
    expect(decodeServerPushEvent({ kind: "thread.upserted" })).toBeNull();
    expect(decodeServerPushEvent({ kind: "approval.updated" })).toBeNull();
    expect(decodeServerPushEvent({ kind: "thread.live" })).toBeNull();
  });

  test("falls back to the full push-event union for rare kinds", () => {
    expect(decodeServerPushEvent({ kind: "schedule.deleted", taskId: "task-1" })).toEqual({
      kind: "schedule.deleted",
      taskId: ScheduledTaskId.make("task-1"),
    });
    expect(decodeServerPushEvent({ kind: "schedule.deleted" })).toBeNull();
    expect(decodeServerPushEvent({ kind: "thread.deleted", threadId: "thread-1" })).toEqual({
      kind: "thread.deleted",
      threadId: ThreadId.make("thread-1"),
    });
  });

  test("wsSupervisor flush() synchronously delivers queued push events", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, bunServer) {
        if (bunServer.upgrade(request)) return undefined;
        return new Response("upgrade failed", { status: 400 });
      },
      websocket: {
        open(ws) {
          ws.send(
            JSON.stringify({
              kind: "turn.delta",
              threadId: "thread-1",
              turnId: "turn-1",
              channel: "assistant",
              delta: "hello",
            }),
          );
        },
        message() {},
      },
    });

    const batches: Array<ReadonlyArray<ServerPushEvent>> = [];
    let resolveReceived!: () => void;
    const received = new Promise<void>((resolve) => {
      resolveReceived = resolve;
    });

    const supervisor = createWsSupervisor({
      baseUrl: `http://127.0.0.1:${server.port}`,
      onEvent: () => {
        resolveReceived();
      },
      onEvents: (events) => {
        batches.push(events);
      },
    });

    try {
      await received;
      expect(batches).toHaveLength(0);
      supervisor.flush();
      expect(batches).toHaveLength(1);
      expect(batches[0]).toEqual([
        {
          kind: "turn.delta",
          threadId: ThreadId.make("thread-1"),
          turnId: TurnId.make("turn-1"),
          channel: "assistant",
          delta: "hello",
        },
      ]);
    } finally {
      supervisor.close();
      await server.stop(true);
    }
  });

  test("wsSupervisor sends an initial subscribe filter to an environment socket URL", async () => {
    const messages: string[] = [];
    const subscribed = Promise.withResolvers<void>();
    const eventReceived = Promise.withResolvers<ServerPushEvent>();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, bunServer) {
        if (bunServer.upgrade(request)) return undefined;
        return new Response("upgrade failed", { status: 400 });
      },
      websocket: {
        message(ws, raw) {
          const text = raw.toString();
          messages.push(text);
          const parsed = JSON.parse(text) as { kind?: string; id?: string };
          if (parsed.kind !== "subscribe") return;
          ws.send(
            JSON.stringify({
              kind: "response",
              id: parsed.id,
              ok: true,
              result: { filter: { kind: "workers", threadIds: ["thread-1"] } },
            }),
          );
          ws.send(
            JSON.stringify({
              kind: "turn.delta",
              threadId: "thread-1",
              turnId: "turn-1",
              channel: "assistant",
              delta: "done",
              offset: 0,
            }),
          );
          subscribed.resolve();
        },
      },
    });
    const supervisor = createWsSupervisor({
      wsUrl: `ws://127.0.0.1:${server.port}/api/environments/env_b/ws`,
      subscribeFilter: { kind: "workers", threadIds: [ThreadId.make("thread-1")] },
      onEvent: (event) => eventReceived.resolve(event),
    });

    try {
      await subscribed.promise;
      expect(messages).toHaveLength(1);
      expect(JSON.parse(messages[0] ?? "")).toEqual({
        kind: "subscribe",
        id: expect.any(String),
        filter: { kind: "workers", threadIds: ["thread-1"] },
      });
      expect(await eventReceived.promise).toMatchObject({
        kind: "turn.delta",
        threadId: "thread-1",
        delta: "done",
      });
    } finally {
      supervisor.close();
      await server.stop(true);
    }
  });
});
