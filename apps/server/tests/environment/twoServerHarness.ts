import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CloudUser,
  EnvironmentId,
  type LinkedEnvironment,
  RelayFrame,
  type SubscribeFilter,
} from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import { cloudStatePath, makeStateStore } from "../../src/cloud/cloudStateStore.ts";
import { startTunnel } from "../../src/cloud/ConnectTunnel.ts";
import {
  createEnvironmentSocketRelay,
  routeEnvironmentSocket,
} from "../../src/environmentSocketProxy.ts";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import { handleRpcMessage } from "../../src/rpc.ts";
import { makeAppLayer, startScuttleServer } from "../../src/server.ts";
import { startLeadLinks } from "../../src/services/environment/remote/leadLinks.ts";
import { RemoteDelegationSupervisor } from "../../src/services/environment/remote/RemoteDelegationSupervisor.ts";
import { AgentService } from "../../src/services/AgentService.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import { EnvironmentTransport } from "../../src/services/environment/remote/EnvironmentTransport.ts";
import { matchesSubscribeFilter } from "../../src/wsEventBatcher.ts";
import { ACCOUNT_HASH, SESSION_TOKEN, USER } from "../cloud/cloudHarness.ts";
import { waitUntil } from "../support/wait.ts";
import { removeDir } from "../support/removeDir.ts";

export const aId = EnvironmentId.make("env_a");
export const bId = EnvironmentId.make("env_b");
export const machineToken = "test-machine-token";
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(RelayFrame));

export const linkedEnvironment = (id: EnvironmentId): LinkedEnvironment => ({
  id,
  name: id,
  hostname: `${id}.test`,
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.7.2",
  status: "online",
  localServer: "up",
  relayConnected: true,
  lastSeenAt: "2026-12-16T07:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
});

export const setSession = (issuer: string, dataDir: string) =>
  Effect.gen(function* () {
    const store = makeStateStore(cloudStatePath(dataDir));

    yield* store.update((state) => ({
      ...state,
      session: {
        token: SESSION_TOKEN,
        issuer,
        user: Schema.decodeUnknownSync(CloudUser)(USER),
        signedInAt: new Date().toISOString(),
        accountHash: null,
      },
    }));
  });

type SocketData = { kind: "tunnel"; id: EnvironmentId } | { kind: "client"; sid: string };

type Intercept = (call: string, phase: "request" | "reply") => Response | undefined;

export const fakeRelay = () => {
  const tunnels = new Map<EnvironmentId, ServerWebSocket<SocketData>>();
  const clients = new Map<string, ServerWebSocket<SocketData>>();
  const tickets = new Set<string>();
  const pending = new Map<string, (response: Response) => void>();
  const calls: string[] = [];
  let offline = false;
  let lostLaunch: "once" | "offline" | null = null;
  let intercept: Intercept = () => undefined;
  let fleet: (request: Request) => Promise<Response> = async () =>
    new Response(null, { status: 404 });
  let minted = 0;
  let ready = 0;
  const base = `/v1/environments/${bId}`;

  const send = (frame: RelayFrame, id = bId) => tunnels.get(id)?.send(JSON.stringify(frame));

  const proxy = async (request: Request, path: string, peer: EnvironmentId) => {
    if (offline || !tunnels.has(peer)) return new Response(null, { status: 503 });
    const call = `${request.method} ${path}`;
    const blocked = intercept(call, "request");
    if (blocked) return blocked;
    const id = crypto.randomUUID();
    const body = Buffer.from(await request.arrayBuffer());
    const result = Promise.withResolvers<Response>();
    pending.set(id, result.resolve);
    calls.push(call);
    send(
      Schema.decodeUnknownSync(RelayFrame)({
        t: "http.req",
        id,
        method: request.method,
        path,
        headers: Object.fromEntries(request.headers),
        ...(body.length ? { bodyBase64: body.toString("base64") } : {}),
      }),
      peer,
    );
    const timer = setTimeout(() => result.resolve(new Response(null, { status: 504 })), 30_000);

    try {
      const response = await result.promise;
      const lost = intercept(call, "reply");
      if (lost) return lost;
      if (lostLaunch && request.method === "POST" && path === "/api/threads/inbound-delegations") {
        offline = lostLaunch === "offline";
        lostLaunch = null;
        return new Response(null, { status: 504 });
      }
      return response;
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  };

  const fromTunnel = (frame: RelayFrame) => {
    if (frame.t === "http.res") {
      const body = frame.bodyBase64 ? Buffer.from(frame.bodyBase64, "base64") : null;
      pending.get(frame.id)?.(new Response(body, { headers: frame.headers, status: frame.status }));
    }
    if (frame.t === "ws.close") clients.get(frame.sid)?.close();
    if (frame.t !== "ws.msg") return;

    if (frame.data.includes('"kind":"pong"')) ready++;
    clients.get(frame.sid)?.send(frame.data);
  };

  const relay = Bun.serve<SocketData>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request, server) {
      const url = new URL(request.url);
      const path = url.pathname;
      const auth = request.headers.get("authorization");
      const unauthorized = () => new Response(null, { status: 401 });

      const tunnel = /^\/v1\/environments\/([^/]+)\/tunnel$/.exec(path);
      if (tunnel) {
        if (auth !== `Bearer ${machineToken}`) return unauthorized();
        if (
          server.upgrade(request, { data: { kind: "tunnel", id: EnvironmentId.make(tunnel[1]!) } })
        )
          return;

        return new Response(null, { status: 400 });
      }

      if (path === `${base}/ws`) {
        if (offline) return new Response(null, { status: 503 });
        if (!tickets.delete(url.searchParams.get("ticket") ?? "")) return unauthorized();
        if (server.upgrade(request, { data: { kind: "client", sid: crypto.randomUUID() } })) return;

        return new Response(null, { status: 400 });
      }

      if (auth !== `Bearer ${SESSION_TOKEN}`) return unauthorized();
      if (path === "/v1/auth/me") return Response.json({ user: USER, accountHash: ACCOUNT_HASH });
      if (path === "/v1/environments")
        return Response.json({ environments: [aId, ...tunnels.keys()].map(linkedEnvironment) });
      for (const peer of tunnels.keys()) {
        const prefix = `/v1/environments/${peer}/proxy`;
        if (path.startsWith(`${prefix}/`))
          return proxy(request, path.slice(prefix.length) + url.search, peer);
      }
      if (path === `${base}/ws-ticket` && request.method === "POST") {
        const ticket = crypto.randomUUID();
        minted++;
        tickets.add(ticket);

        return Response.json({ ticket, expiresAt: new Date(Date.now() + 30_000).toISOString() });
      }

      return fleet(request);
    },
    websocket: {
      open(ws) {
        if (ws.data.kind === "tunnel") {
          tunnels.set(ws.data.id, ws);
          return;
        }

        const sid = ws.data.sid;
        clients.set(sid, ws);
        send({ t: "ws.open", sid });
        send({ t: "ws.msg", sid, data: JSON.stringify({ kind: "ping", id: sid }) });
      },
      message(ws, data) {
        if (ws.data.kind === "tunnel") fromTunnel(decode(data.toString()));
        else send({ t: "ws.msg", sid: ws.data.sid, data: data.toString() });
      },
      close(ws) {
        if (ws.data.kind === "tunnel") {
          tunnels.delete(ws.data.id);
          return;
        }
        clients.delete(ws.data.sid);
        send({ t: "ws.close", sid: ws.data.sid });
      },
    },
  });

  return {
    url: relay.url.origin,
    calls,
    connected: (id = bId) => tunnels.has(id),
    sockets: () => clients.size,
    ready: () => ready,
    ticketCount: () => minted,
    dropLaunchReply: (mode: "once" | "offline") => {
      lostLaunch = mode;
    },
    /** Answers a call in place of the peer, before it arrives there or after it was handled. */
    intercept: (next: Intercept) => {
      intercept = next;
    },
    /** Answers what Connect itself stores: the synced agents and threads. */
    serveFleet: (next: typeof fleet) => {
      fleet = next;
    },
    setOffline: (value: boolean) => {
      offline = value;
      if (offline) for (const ws of clients.values()) ws.close(1012);
    },
    disconnect: () => {
      for (const ws of clients.values()) ws.close(1012);
    },
    stop: () => relay.stop(true),
  };
};

export const serverConfig = (dataDir: string, url: string) => ({
  host: "127.0.0.1",
  port: 0,
  dbPath: join(dataDir, "test.sqlite"),
  dataDir,
  seedCwdProject: false,
  cloud: { url },
});

const startA = async (dataDir: string, url: string) => {
  await Effect.runPromise(setSession(url, dataDir));
  const apiBaseUrlRef = { url: "http://127.0.0.1:0" };
  const runtime = ManagedRuntime.make(
    makeAppLayer({ ...serverConfig(dataDir, url), apiBaseUrlRef }),
  );
  const bus = await runtime.runPromise(EventBus);
  type LocalSocketData =
    | { readonly kind: "rpc" }
    | {
        readonly kind: "environment";
        readonly relay: ReturnType<typeof createEnvironmentSocketRelay>;
      };
  const clients = new Map<ServerWebSocket<LocalSocketData>, SubscribeFilter>();
  const server = Bun.serve<LocalSocketData>({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request, bunServer) {
      const url = new URL(request.url);
      if (url.pathname === "/ws") {
        const upgraded = bunServer.upgrade(request, { data: { kind: "rpc" } });
        return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
      }
      if (
        request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
        url.pathname.startsWith("/api/environments/")
      ) {
        const route = routeEnvironmentSocket(request, url);
        if (route.kind === "reject") return route.response;
        if (route.kind === "upgrade") {
          const relay = createEnvironmentSocketRelay((handlers) =>
            runtime.runPromise(
              Effect.flatMap(EnvironmentTransport, (transport) =>
                transport.subscribe(route.environmentId, handlers),
              ),
            ),
          );
          const upgraded = bunServer.upgrade(request, {
            data: { kind: "environment", relay },
          });
          return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
        }
      }

      return (
        (await runtime.runPromise(handleApiRequest(request, url))) ??
        new Response(null, { status: 404 })
      );
    },
    websocket: {
      open(ws) {
        if (ws.data.kind === "environment") {
          ws.data.relay.open(ws);
          return;
        }
        clients.set(ws, { kind: "all" });
      },
      async message(ws, raw) {
        if (ws.data.kind === "environment") {
          ws.data.relay.message(raw);
          return;
        }
        const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
        const reply = await runtime.runPromise(
          handleRpcMessage(text, {
            onSubscribe: (filter) => {
              if (clients.has(ws)) clients.set(ws, filter);
            },
          }),
        );
        ws.send(JSON.stringify(reply));
      },
      close(ws) {
        if (ws.data.kind === "environment") {
          ws.data.relay.close();
          return;
        }
        clients.delete(ws);
      },
    },
  });
  apiBaseUrlRef.url = server.url.origin;
  await runtime.runPromise(Effect.flatMap(AgentService, (agents) => agents.resumeAfterRestart()));
  await runtime.runPromise(
    Effect.flatMap(RemoteDelegationSupervisor, (supervisor) => supervisor.start()),
  );
  await runtime.runPromise(startLeadLinks());
  const unsubscribe = bus.subscribe((event) => {
    const encoded = JSON.stringify(event);
    for (const [client, filter] of clients) {
      if (!matchesSubscribeFilter(filter, event)) continue;
      try {
        client.send(encoded);
      } catch {
        clients.delete(client);
      }
    }
  });

  return {
    runtime,
    url: server.url.origin,
    stop: async () => {
      unsubscribe();
      await server.stop(true);
      await runtime.dispose();
    },
  };
};

export const twoServerHarness = async () => {
  const root = mkdtempSync(join(tmpdir(), "scuttle-relay-"));
  const relay = fakeRelay();
  const cleanup: Array<() => void | Promise<void>> = [() => removeDir(root), relay.stop];
  const stop = async () => {
    while (cleanup.length) await cleanup.pop()?.();
  };

  try {
    const addPeer = async (id: EnvironmentId, name: string) => {
      const dataDir = mkdtempSync(join(root, "peer-"));
      const peer = await startScuttleServer({
        ...serverConfig(dataDir, relay.url),
        version: `0.7.2-test-${name.toLowerCase()}`,
      });
      cleanup.push(peer.stop);
      const creds = { server: relay.url, environmentId: id, environmentName: name, machineToken };
      const closeTunnel = startTunnel(creds, peer.url, () => peer.authToken);
      if (!closeTunnel) throw new Error("Could not start the test tunnel.");
      cleanup.push(closeTunnel);
      await waitUntil(() => relay.connected(id));

      return { peer, path: join(dataDir, "test.sqlite") };
    };
    const { peer: b, path: bPath } = await addPeer(bId, "B");

    writeFileSync(
      join(root, "cloud.json"),
      JSON.stringify({ server: relay.url, machineToken, environmentId: aId, environmentName: "A" }),
    );
    let a = await startA(root, relay.url);
    cleanup.push(() => a.stop());
    const restartA = async () => {
      await a.stop();
      a = await startA(root, relay.url);
      return a;
    };

    return {
      get a() {
        return a;
      },
      b,
      bPath,
      addPeer,
      restartA,
      relay,
      stop,
      [Symbol.asyncDispose]: stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
};
