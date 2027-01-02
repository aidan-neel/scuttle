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

describe("wsSupervisor.subscribe", () => {
  const watching = (threadId: string) => ({
    kind: "watching" as const,
    threadIds: [ThreadId.make(threadId)],
  });

  const withServer = async (
    reply: (id: string, send: (response: object) => void) => object | null,
    run: (context: {
      readonly supervisor: ReturnType<typeof createWsSupervisor>;
      readonly received: unknown[];
      readonly dropClient: () => void;
      readonly nextOpen: () => Promise<void>;
    }) => Promise<void>,
  ) => {
    const received: unknown[] = [];
    let opened = Promise.withResolvers<void>();
    let dropClient = () => {};
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, host) {
        if (host.upgrade(request)) return undefined;
        return new Response(null, { status: 400 });
      },
      websocket: {
        open(ws) {
          dropClient = () => ws.close();
        },
        message(ws, raw) {
          const { id, filter } = JSON.parse(raw.toString());
          received.push(filter);
          const send = (response: object) => ws.send(JSON.stringify(response));
          const answer = reply(id, send);
          if (answer !== null) send(answer);
        },
      },
    });
    const supervisor = createWsSupervisor({
      wsUrl: `ws://127.0.0.1:${server.port}`,
      onOpen: () => opened.resolve(),
    });
    try {
      await opened.promise;
      await run({
        supervisor,
        received,
        dropClient: () => dropClient(),
        nextOpen: () => {
          opened = Promise.withResolvers<void>();
          return opened.promise;
        },
      });
    } finally {
      supervisor.close();
      await server.stop(true);
    }
  };
  const accept = (id: string) => ({ kind: "response", id, ok: true, result: {} });

  test("settles after the server has the filter, and sends it again on reconnect", async () => {
    await withServer(accept, async ({ supervisor, received, dropClient, nextOpen }) => {
      await supervisor.subscribe(watching("thread-1"));
      expect(received).toEqual([watching("thread-1")]);

      const reopened = nextOpen();
      dropClient();
      await reopened;
      await supervisor.subscribe(watching("thread-2"));

      expect(received).toEqual([watching("thread-1"), watching("thread-1"), watching("thread-2")]);
    });
  });

  test("waits for the replayed filter before reporting a reconnect", async () => {
    const replay = Promise.withResolvers<() => void>();
    let first = true;
    await withServer(
      (id, send) => {
        if (first) {
          first = false;
          return accept(id);
        }
        replay.resolve(() => send(accept(id)));
        return null;
      },
      async ({ supervisor, dropClient, nextOpen }) => {
        await supervisor.subscribe(watching("thread-1"));
        let ready = false;
        const reopened = nextOpen().then(() => {
          ready = true;
        });
        dropClient();
        const confirm = await replay.promise;
        expect(ready).toBe(false);
        confirm();
        await reopened;
        expect(ready).toBe(true);
      },
    );
  });

  test("subscriptions work without crypto.randomUUID", async () => {
    const ids: string[] = [];
    await withServer(
      (id) => {
        ids.push(id);
        return accept(id);
      },
      async ({ supervisor }) => {
        const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
        Object.defineProperty(crypto, "randomUUID", { configurable: true, value: undefined });
        try {
          await supervisor.subscribe(watching("thread-1"));
          await supervisor.subscribe(watching("thread-2"));
          expect(ids).toEqual(["sub-1", "sub-2"]);
        } finally {
          if (original) Object.defineProperty(crypto, "randomUUID", original);
          else Reflect.deleteProperty(crypto, "randomUUID");
        }
      },
    );
  });

  test("settles when an older server rejects the filter", async () => {
    const reject = () => ({ kind: "error", message: "Invalid request." });

    await withServer(reject, async ({ supervisor, received }) => {
      await supervisor.subscribe(watching("thread-1"));
      expect(received).toHaveLength(1);
    });
  });

  test("settles when the supervisor closes before a reply", async () => {
    await withServer(
      () => null,
      async ({ supervisor }) => {
        const subscribed = supervisor.subscribe(watching("thread-1"));
        supervisor.close();
        expect(await subscribed).toBeUndefined();
      },
    );
  });
});
