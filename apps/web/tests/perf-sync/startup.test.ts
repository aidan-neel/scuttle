import { expect, test } from "bun:test";
import {
  attachLocal,
  initialWorkspaceController,
  prefetchInitialWorkspace,
} from "../../src/lib/workspaceController.ts";

test("prefetch and StrictMode reattachment share one HTTP request and socket", async () => {
  let requests = 0;
  let sockets = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, host) {
      if (host.upgrade(request)) return;
      if (new URL(request.url).pathname !== "/api/workspace")
        return new Response(null, { status: 404 });
      requests++;
      return Response.json({ projects: [], agents: [], threads: [], providers: [] });
    },
    websocket: {
      open() {
        sockets++;
      },
      message() {},
    },
  });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { scuttleDesktop: { info: { serverUrl: server.url.origin } } },
  });
  let stop: (() => void) | undefined;
  try {
    prefetchInitialWorkspace();
    const controller = initialWorkspaceController();
    attachLocal(controller)();
    stop = attachLocal(controller);
    for (let i = 0; i < 100 && controller.store.getState().loading; i++) await Bun.sleep(10);
    expect(controller.store.getState().error).toBeNull();
    expect(controller.store.getState().loading).toBe(false);
    await Bun.sleep(300);
    expect(requests).toBe(1);
    expect(sockets).toBe(1);
  } finally {
    stop?.();
    await Promise.resolve();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
    await server.stop(true);
  }
});
