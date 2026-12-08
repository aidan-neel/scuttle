import { afterEach, describe, expect, it } from "bun:test";
import { DevServerId } from "@scuttle/shared/ids";
import { describeApiError } from "../src/httpHelpers.ts";
import { createScuttleDevServerApi } from "../src/devServerApi.ts";

const originalFetch = globalThis.fetch;

const SERVER = {
  id: "ds-1",
  origin: "managed",
  projectId: "project-1",
  threadId: null,
  name: "web",
  command: "bun run dev",
  cwd: "/repo",
  startedAt: "2026-12-08T00:00:00.000Z",
  lastOutputAt: null,
  status: "running",
  pid: 42,
  port: 5173,
  url: "http://localhost:5173",
};

const TUNNEL = {
  id: "tn-1",
  label: "web",
  transport: "local",
  environmentId: null,
  environmentName: "This machine",
  devServerId: "ds-1",
  remoteHost: "127.0.0.1",
  remotePort: 5173,
  localPort: 41000,
  localUrl: "http://localhost:41000",
  proxyPath: "/api/tunnels/tn-1/proxy/",
  openedAt: "2026-12-08T00:00:00.000Z",
  status: "open",
};

interface Captured {
  readonly route: string;
  readonly body: unknown;
}

const stubFetch = (respond: (url: string) => { status?: number; body?: unknown }) => {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace("http://host:1", "");
    calls.push({ route: `${init?.method ?? "GET"} ${url}`, body: init?.body });
    const { status = 200, body = null } = respond(url);
    return status === 204
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
};

describe("createScuttleDevServerApi", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("calls each dev server and tunnel endpoint and decodes the responses", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/close")) return { status: 204 };
      if (url.includes("/logs")) return { body: { id: "ds-1", lines: [], truncated: false } };
      if (url.endsWith("/start")) return { body: { server: SERVER, reused: true } };
      if (url.endsWith("/tunnels/open")) return { body: { tunnel: TUNNEL, reused: false } };
      if (url === "/api/tunnels") return { body: [TUNNEL] };
      if (url.startsWith("/api/dev-servers?") || url === "/api/dev-servers") {
        return { body: [SERVER] };
      }
      return { body: SERVER };
    });
    const api = createScuttleDevServerApi("http://host:1/");

    expect((await api.listDevServers({ projectId: "project 1" }))[0]?.status).toBe("running");
    expect((await api.startDevServer({ command: "bun run dev", cwd: "/repo" })).reused).toBe(true);
    expect((await api.stopDevServer("ds/1")).name).toBe("web");
    await api.restartDevServer("ds-1");
    expect((await api.getDevServerLogs("ds-1", { tail: 200 })).truncated).toBe(false);
    expect((await api.listTunnels())[0]?.localPort).toBe(41000);
    expect((await api.openTunnel({ devServerId: DevServerId.make("ds-1") })).tunnel.label).toBe(
      "web",
    );
    await api.closeTunnel("tn-1");

    expect(calls.map((call) => call.route)).toEqual([
      "GET /api/dev-servers?projectId=project+1",
      "POST /api/dev-servers/start",
      "POST /api/dev-servers/ds%2F1/stop",
      "POST /api/dev-servers/ds-1/restart",
      "GET /api/dev-servers/ds-1/logs?tail=200",
      "GET /api/tunnels",
      "POST /api/tunnels/open",
      "POST /api/tunnels/tn-1/close",
    ]);
    expect(calls[1]?.body).toBe(JSON.stringify({ command: "bun run dev", cwd: "/repo" }));
  });

  it("rejects a response that does not match the contract", async () => {
    stubFetch(() => ({ body: [{ ...SERVER, status: "running", port: null }] }));

    await expect(createScuttleDevServerApi().listDevServers()).rejects.toBeDefined();
  });

  it("surfaces the server's error message when a start fails", async () => {
    stubFetch(() => ({ status: 400, body: { error: "cwd is outside the project." } }));
    const error = await createScuttleDevServerApi()
      .startDevServer({ command: "bun run dev", cwd: "/elsewhere" })
      .catch((cause: unknown) => cause);

    expect(describeApiError(error, "fallback")).toBe("cwd is outside the project.");
  });
});
