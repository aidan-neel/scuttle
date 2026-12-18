import { expect, test } from "bun:test";
import { createWsSupervisor } from "../src/wsClient.ts";

test("hidden deltas wait for a slower flush and drain on visibility", async () => {
  const page = Object.assign(new EventTarget(), { hidden: true });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  const received = Promise.withResolvers<void>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, host) {
      if (host.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      open(ws) {
        ws.send(
          JSON.stringify({
            kind: "turn.delta",
            threadId: "t",
            turnId: "a",
            delta: "text",
            channel: "assistant",
          }),
        );
      },
      message() {},
    },
  });
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  let count = 0;
  const supervisor = createWsSupervisor({
    baseUrl: server.url.origin,
    onEvent: () => received.resolve(),
    onEvents: (events) => (count += events.length),
  });
  try {
    await received.promise;
    await Bun.sleep(120);
    expect(count).toBe(0);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(count).toBe(1);
  } finally {
    supervisor.close();
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
    await server.stop(true);
  }
});
