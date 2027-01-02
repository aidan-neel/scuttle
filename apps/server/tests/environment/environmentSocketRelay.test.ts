import { expect, test } from "bun:test";
import type { ServerPushEvent, SubscribeFilter } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import type { RemoteSocketHandlers } from "../../src/services/environment/remote/remoteSocket.ts";
import { createEnvironmentSocketRelay } from "../../src/environmentSocketProxy.ts";

const delta = (threadId: string): ServerPushEvent => ({
  kind: "turn.delta",
  threadId: ThreadId.make(threadId),
  turnId: TurnId.make("turn-1"),
  channel: "assistant",
  delta: "hello",
});

test("watching other threads filters a linked machine's stream without subscribing to it again", () => {
  const upstream: SubscribeFilter[] = [];
  let emit: (event: ServerPushEvent) => void = () => undefined;
  const sent: Array<{ readonly kind: string; readonly threadId?: string }> = [];
  const relay = createEnvironmentSocketRelay(async ({ filter, onEvent, onSubscribed }) => {
    onSubscribed?.();
    if (filter !== undefined) upstream.push(filter);
    if (onEvent !== undefined) emit = onEvent;
    return () => undefined;
  });
  const client = {
    send: (text: string) => sent.push(JSON.parse(text)),
    close: () => undefined,
  };
  const watch = (...threadIds: string[]) =>
    relay.message(
      JSON.stringify({ kind: "subscribe", id: "s", filter: { kind: "watching", threadIds } }),
    );

  relay.open(client);
  watch("thread-1");
  emit(delta("thread-1"));
  emit(delta("thread-2"));
  watch("thread-2");
  emit(delta("thread-1"));
  emit({ kind: "thread.deleted", threadId: ThreadId.make("thread-1") });

  expect(upstream).toEqual([{ kind: "all" }]);
  expect(sent.map(({ kind, threadId }) => [kind, threadId])).toEqual([
    ["response", undefined],
    ["turn.delta", "thread-1"],
    ["response", undefined],
    ["thread.deleted", "thread-1"],
  ]);
});

test("confirms a watch only after upstream registration and resyncs once after reconnect", async () => {
  const upstream = Promise.withResolvers<RemoteSocketHandlers>();
  const sent: unknown[] = [];
  const relay = createEnvironmentSocketRelay(async (handlers) => {
    upstream.resolve(handlers);
    return () => undefined;
  });
  relay.open({ send: (text) => sent.push(JSON.parse(text)), close: () => undefined });
  const filter = { kind: "watching", threadIds: ["thread-1"] };
  const watch = (id: string) => relay.message(JSON.stringify({ kind: "subscribe", id, filter }));
  const response = (id: string) => ({ kind: "response", id, ok: true, result: { filter } });
  watch("initial");
  const handlers = await upstream.promise;
  handlers.onStateChange?.({ kind: "connected", route: "relay", rttMs: 1 });
  expect(sent).toEqual([]);
  handlers.onSubscribed?.();
  expect(sent).toEqual([response("initial")]);

  handlers.onStateChange?.({ kind: "connecting" });
  watch("next");
  handlers.onStateChange?.({ kind: "connected", route: "relay", rttMs: 1 });
  expect(sent).toEqual([response("initial")]);
  handlers.onSubscribed?.();
  handlers.onSubscribed?.();
  expect(sent).toEqual([response("initial"), response("next"), { kind: "resync" }]);
  relay.close();
});
