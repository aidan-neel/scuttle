import { describe, expect, it } from "bun:test";
import type { DevServerSnapshot, TunnelSnapshot } from "@scuttle/contracts";
import { DevServerId, ProjectId, TunnelId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { handleDevServerApiRequest } from "../../src/devServerRoutes.ts";
import {
  DevServerError,
  DevServerService,
} from "../../src/services/devServers/DevServerService.ts";
import { TunnelError, TunnelService } from "../../src/services/devServers/TunnelService.ts";

const SERVER: DevServerSnapshot = {
  id: DevServerId.make("ds-1"),
  origin: "managed",
  projectId: null,
  threadId: null,
  name: "web",
  command: "bun dev",
  cwd: "/repo",
  startedAt: "2026-12-08T00:00:00.000Z",
  lastOutputAt: null,
  status: "running",
  pid: 1,
  port: 5173,
  url: "http://localhost:5173",
};

const TUNNEL: TunnelSnapshot = {
  id: TunnelId.make("tn-1"),
  label: "Web",
  transport: "local",
  environmentId: null,
  environmentName: "This machine",
  devServerId: null,
  remoteHost: "127.0.0.1",
  remotePort: 5173,
  localPort: 9000,
  localUrl: "http://localhost:9000",
  proxyPath: "/api/tunnels/tn-1/proxy/",
  openedAt: "2026-12-08T00:00:00.000Z",
  status: "open",
};

interface Calls {
  list: Array<unknown>;
  logs: Array<[string, number | undefined]>;
  proxy: Array<[string, string]>;
}

const makeLayer = (calls: Calls, reused: boolean) =>
  Layer.mergeAll(
    Layer.succeed(DevServerService, {
      start: () => Effect.succeed({ server: SERVER, reused }),
      list: (filter) => Effect.sync(() => (calls.list.push(filter), [SERVER])),
      get: () => Effect.succeed(SERVER),
      stop: (id) =>
        id === "missing"
          ? Effect.fail(new DevServerError({ reason: "not-found", detail: "No such server." }))
          : Effect.succeed({ ...SERVER, status: "stopped" as const, exitCode: 0, stoppedAt: "x" }),
      restart: () => Effect.fail(new DevServerError({ reason: "limit", detail: "Too many." })),
      logs: (id, tail) =>
        Effect.sync(() => {
          calls.logs.push([id, tail]);
          return { id, lines: [], truncated: false };
        }),
      release: () => Effect.void,
      restore: () => Effect.void,
    }),
    Layer.succeed(TunnelService, {
      open: () => Effect.succeed({ tunnel: TUNNEL, reused }),
      list: () => Effect.succeed([TUNNEL]),
      close: (id) =>
        id === "other"
          ? Effect.fail(new TunnelError({ reason: "forbidden", detail: "Not yours." }))
          : Effect.void,
      proxy: (id, _request, path) =>
        Effect.sync(() => {
          calls.proxy.push([id, path]);
          return new Response("upstream", { status: 207 });
        }),
    }),
  );

const send = async (method: string, path: string, body?: unknown, reused = false) => {
  const calls: Calls = { list: [], logs: [], proxy: [] };
  const request = new Request(`http://127.0.0.1${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const response = await Effect.runPromise(
    handleDevServerApiRequest(request, new URL(request.url)).pipe(
      Effect.provide(makeLayer(calls, reused)),
    ),
  );
  return { response, calls };
};

describe("dev server routes", () => {
  it("returns null for unrelated paths", async () => {
    expect((await send("GET", "/api/preview/tabs")).response).toBeNull();
    expect((await send("GET", "/api/dev-serversX")).response).toBeNull();
  });

  it("lists servers and filters by a valid projectId", async () => {
    const all = await send("GET", "/api/dev-servers");
    expect(all.response?.status).toBe(200);
    expect(await all.response?.json()).toHaveLength(1);

    const filtered = await send("GET", "/api/dev-servers?projectId=p1");
    expect(filtered.calls.list).toEqual([{ projectId: ProjectId.make("p1") }]);
  });

  it("starts with 201 and reuses with 200", async () => {
    const body = { command: "bun dev", cwd: "/repo" };

    expect((await send("POST", "/api/dev-servers/start", body)).response?.status).toBe(201);
    expect((await send("POST", "/api/dev-servers/start", body, true)).response?.status).toBe(200);
  });

  it("rejects an invalid start body with 400", async () => {
    const { response } = await send("POST", "/api/dev-servers/start", { cwd: "/repo" });

    expect(response?.status).toBe(400);
  });

  it("maps service errors to statuses", async () => {
    expect((await send("POST", "/api/dev-servers/missing/stop")).response?.status).toBe(404);
    expect((await send("POST", "/api/dev-servers/ds-1/restart")).response?.status).toBe(429);
    expect((await send("POST", "/api/tunnels/other/close")).response?.status).toBe(403);
  });

  it("stops a server", async () => {
    const { response } = await send("POST", "/api/dev-servers/ds-1/stop");

    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ status: "stopped" });
  });

  it("defaults the log tail to 200 and validates the range", async () => {
    expect((await send("GET", "/api/dev-servers/ds-1/logs")).calls.logs).toEqual([["ds-1", 200]]);
    expect((await send("GET", "/api/dev-servers/ds-1/logs?tail=500")).calls.logs).toEqual([
      ["ds-1", 500],
    ]);

    for (const tail of ["0", "501", "abc", "1.5"]) {
      const { response } = await send("GET", `/api/dev-servers/ds-1/logs?tail=${tail}`);
      expect(response?.status).toBe(400);
    }
  });

  it("lists, opens, and closes tunnels", async () => {
    expect(await (await send("GET", "/api/tunnels")).response?.json()).toHaveLength(1);
    expect((await send("POST", "/api/tunnels/open", { port: 1 }, false)).response?.status).toBe(
      201,
    );
    expect((await send("POST", "/api/tunnels/open", {}, true)).response?.status).toBe(200);

    const closed = (await send("POST", "/api/tunnels/tn-1/close")).response;
    expect(closed?.status).toBe(204);
  });

  it("passes the proxy path and upstream response through", async () => {
    const { response, calls } = await send("GET", "/api/tunnels/tn-1/proxy/assets/app.js?x=1");

    expect(response?.status).toBe(207);
    expect(await response?.text()).toBe("upstream");
    expect(calls.proxy).toEqual([["tn-1", "/assets/app.js"]]);

    expect((await send("POST", "/api/tunnels/tn-1/proxy/")).calls.proxy).toEqual([["tn-1", "/"]]);
  });

  it("redirects a proxy path without a trailing slash and keeps the query", async () => {
    const { response, calls } = await send("GET", "/api/tunnels/tn-1/proxy?a=b");

    expect(response?.status).toBe(308);
    expect(response?.headers.get("Location")).toBe("/api/tunnels/tn-1/proxy/?a=b");
    expect(calls.proxy).toEqual([]);
  });
});
