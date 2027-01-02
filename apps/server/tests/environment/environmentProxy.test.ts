import { describe, expect, it } from "bun:test";
import { type ServerPushEvent, type SubscribeFilter, UploadedAttachment } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { handleEnvironmentProxyRequest } from "../../src/environmentProxy.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import {
  EnvironmentTransport,
  type RemoteHttpResponse,
  type RemoteRequestInit,
  RemoteTransportError,
} from "../../src/services/environment/remote/EnvironmentTransport.ts";
import { waitUntil } from "../support/wait.ts";
import { signedInFetch } from "../support/signedIn.ts";
import { makeEnvironmentLinks } from "../../src/services/environment/remote/environmentLinks.ts";
import { bId, twoServerHarness } from "./twoServerHarness.ts";

const decodeUploadedAttachment = Schema.decodeUnknownSync(UploadedAttachment);
const unused = () => Effect.die("not used");

const makeTransport = (
  request: (
    id: string,
    init: RemoteRequestInit,
  ) => Effect.Effect<RemoteHttpResponse, RemoteTransportError>,
) =>
  EnvironmentTransport.of({
    self: unused,
    selfId: unused,
    links: makeEnvironmentLinks(),
    listFleet: unused,
    connection: unused,
    request,
    call: unused,
    subscribe: unused,
  });

const callProxy = (request: Request, transport: ReturnType<typeof makeTransport>) =>
  Effect.runPromise(
    handleEnvironmentProxyRequest(request, new URL(request.url)).pipe(
      Effect.provideService(EnvironmentTransport, transport),
    ),
  );

const callCapturing = () => {
  const calls: Array<{ readonly id: string; readonly init: RemoteRequestInit }> = [];
  const transport = makeTransport((id, init) =>
    Effect.sync(() => {
      calls.push({ id, init });
      return {
        status: 200,
        headers: new Headers({
          "content-type": "text/html",
          "set-cookie": "remote=1",
          cookie: "local=1",
          authorization: "Bearer remote",
          "proxy-authorization": "Basic remote",
          "access-control-allow-origin": "*",
          "access-control-expose-headers": "X-Secret",
          "content-encoding": "gzip",
          "x-upstream": "yes",
        }),
        body: Buffer.from("<html>remote</html>"),
      };
    }),
  );
  return { calls, transport };
};

describe("environment HTTP proxy", () => {
  it("lists vault metadata on the selected linked machine", async () => {
    const { calls, transport } = callCapturing();
    const request = new Request("http://local.test/api/environments/env_b/proxy/api/secrets/vault");
    const response = await callProxy(request, transport);

    expect(response?.status).toBe(200);
    expect(calls[0]).toMatchObject({
      id: "env_b",
      init: { method: "GET", path: "/api/secrets/vault", timeoutMs: 30_000 },
    });
  });

  it("uses extended timeouts for heavy remote routes", async () => {
    const { calls, transport } = callCapturing();
    const response = await callProxy(
      new Request(
        "http://local.test/api/environments/env_b/proxy/api/threads/t-1/move-environment",
      ),
      transport,
    );

    expect(response?.status).toBe(200);
    expect(calls[0]).toMatchObject({
      id: "env_b",
      init: {
        method: "GET",
        path: "/api/threads/t-1/move-environment",
        timeoutMs: 120_000,
      },
    });
  });

  it("proxies provider-auth requests with extended timeout so remote machines manage local auth", async () => {
    const { calls, transport } = callCapturing();
    const response = await callProxy(
      new Request(
        "http://local.test/api/environments/env_b/proxy/api/provider-auth/antigravity/login",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ remote: true }),
        },
      ),
      transport,
    );

    expect(response?.status).toBe(200);
    expect(calls[0]).toMatchObject({
      id: "env_b",
      init: {
        method: "POST",
        path: "/api/provider-auth/antigravity/login",
        body: JSON.stringify({ remote: true }),
        timeoutMs: 120_000,
      },
    });
  });

  it("refuses foreign origins on GET, POST, PUT, PATCH, DELETE, and OPTIONS", async () => {
    const { calls, transport } = callCapturing();
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const response = await callProxy(
        new Request("http://local.test/api/environments/env_b/proxy/api/workspace", {
          method,
          headers: { origin: "https://untrusted.test" },
        }),
        transport,
      );
      expect(response?.status).toBe(403);
    }
    expect(calls).toEqual([]);
    const preflight = await callProxy(
      new Request("http://local.test/api/environments/env_b/proxy/api/workspace", {
        method: "OPTIONS",
        headers: { origin: "http://local.test" },
      }),
      transport,
    );
    expect(preflight?.status).toBe(204);
    expect(calls).toEqual([]);
  });

  it("rejects traversal, smuggling, and disallowed API segments without forwarding", async () => {
    const { calls, transport } = callCapturing();
    const rejectedPaths = [
      "/api/environments/env_b/proxy/api/%252e%252e/cloud",
      "/api/environments/env_b/proxy/api/%2f..%2fcloud",
      "/api/environments/env_b/proxy/api/..%5ccloud",
      "/api/environments/env_b/proxy/api/%2e%2e/cloud",
      "/api/environments/env_b/proxy/api/../cloud",
      "/api/environments/env_b/proxy/mcp",
      "/api/environments/env_b/proxy/api/environments/env_c/workspace",
      "/api/environments/env_b/proxy/api/cloud/projects",
      "/api/environments/env_b/proxy/api/updates/status",
      "/api/environments/env_b/proxy/api/hooks/x",
      "/api/environments/env_b/proxy/api/unknown/x",
    ];
    for (const path of rejectedPaths) {
      const response = await callProxy(new Request(`http://local.test${path}`), transport);
      expect([400, 403]).toContain(response?.status ?? 0);
    }
    expect(calls).toEqual([]);
  });

  it("forwards allowed requests and strips credentials and CORS headers both ways", async () => {
    const { calls, transport } = callCapturing();
    const response = await callProxy(
      new Request("http://local.test/api/environments/env_b/proxy/api/projects/resolve?verbose=1", {
        method: "POST",
        headers: {
          origin: "http://local.test",
          cookie: "session=local",
          authorization: "Bearer local-secret",
          "proxy-authorization": "Basic local",
          connection: "keep-alive",
          "transfer-encoding": "chunked",
          "access-control-request-method": "POST",
          "content-type": "application/json",
          "x-test": "ok",
        },
        body: JSON.stringify({ hello: "world" }),
      }),
      transport,
    );

    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("<html>remote</html>");
    expect(response?.headers.get("set-cookie")).toBeNull();
    expect(response?.headers.get("cookie")).toBeNull();
    expect(response?.headers.get("authorization")).toBeNull();
    expect(response?.headers.get("proxy-authorization")).toBeNull();
    expect(response?.headers.get("access-control-allow-origin")).toBeNull();
    expect(response?.headers.get("access-control-expose-headers")).toBeNull();
    expect(response?.headers.get("content-encoding")).toBeNull();
    expect(response?.headers.get("x-upstream")).toBe("yes");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response?.headers.get("cache-control")).toBe("no-store");
    expect(response?.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");

    const forwarded = calls.at(-1)!;
    expect(forwarded.id).toBe("env_b");
    expect(forwarded.init.method).toBe("POST");
    expect(forwarded.init.path).toBe("/api/projects/resolve?verbose=1");
    expect(forwarded.init.body).toBe(JSON.stringify({ hello: "world" }));
    const headers = new Headers(forwarded.init.headers);
    for (const name of [
      "cookie",
      "authorization",
      "proxy-authorization",
      "host",
      "origin",
      "connection",
      "transfer-encoding",
      "access-control-request-method",
    ]) {
      expect(headers.get(name)).toBeNull();
    }
    expect(headers.get("x-test")).toBe("ok");
    expect(headers.get("content-type")).toBe("application/json");
  });

  it("maps transport failures to HTTP statuses", async () => {
    const cases = [
      { reason: "offline", status: 503 },
      { reason: "signed-out", status: 401 },
      { reason: "not-linked", status: 404 },
      { reason: "timeout", status: 504 },
      { reason: "too-large", status: 413 },
      { reason: "rejected", status: 400 },
      { reason: "rejected", status: 502, upstreamStatus: 502 },
      { reason: "outdated", status: 502 },
    ] as const;
    for (const entry of cases) {
      const transport = makeTransport(() =>
        Effect.fail(
          new RemoteTransportError({
            reason: entry.reason,
            detail: "remote failure",
            ...("upstreamStatus" in entry ? { status: entry.upstreamStatus } : {}),
          }),
        ),
      );
      const response = await callProxy(
        new Request("http://local.test/api/environments/env_b/proxy/api/workspace"),
        transport,
      );
      expect(response?.status).toBe(entry.status);
    }
  });

  it("proxies HTTP to B and streams B's WebSocket events through the relay", async () => {
    await using harness = await twoServerHarness();
    const { a, b, relay } = harness;

    const workspace = await fetch(`${a.url}/api/environments/${bId}/proxy/api/workspace`, {
      headers: { origin: a.url },
    });
    expect(workspace.status).toBe(200);
    expect(((await workspace.json()) as { projects: unknown[] }).projects).toBeArray();
    expect(workspace.headers.get("x-content-type-options")).toBe("nosniff");
    expect(workspace.headers.get("cache-control")).toBe("no-store");
    expect(workspace.headers.get("content-security-policy")).toContain("sandbox");
    expect(
      (
        await fetch(`${a.url}/api/environments/${bId}/proxy/api/workspace`, {
          headers: { origin: "https://untrusted.test" },
        })
      ).status,
    ).toBe(403);

    const socketUrl = `${a.url.replace(/^http/, "ws")}/api/environments/${bId}/ws`;
    const foreign = new WebSocket(socketUrl, {
      headers: { origin: "https://untrusted.test" },
    });
    const foreignOutcome = await new Promise<string>((resolve) => {
      foreign.addEventListener("open", () => resolve("open"));
      foreign.addEventListener("error", () => resolve("error"));
    });
    expect(foreignOutcome).toBe("error");

    const frames: string[] = [];
    const socket = new WebSocket(socketUrl);
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") frames.push(event.data);
    });
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("proxy socket failed")), {
        once: true,
      });
    });

    socket.send(JSON.stringify({ kind: "ping", id: "ping-1" }));
    await waitUntil(() =>
      frames.some((frame) => frame.includes('"pong"') && frame.includes("ping-1")),
    );
    socket.send(JSON.stringify({ kind: "subscribe", id: "sub-1", filter: { kind: "all" } }));
    await waitUntil(() =>
      frames.some((frame) => frame.includes('"kind":"response"') && frame.includes("sub-1")),
    );

    const toggled = await signedInFetch(b)(`${b.url}/api/model-tiers/enabled`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(toggled.ok).toBeTrue();
    await waitUntil(() => frames.some((frame) => frame.includes('"modelTiers.updated"')));

    relay.disconnect();
    await waitUntil(() => frames.some((frame) => frame.includes('"kind":"resync"')));
    expect(relay.ticketCount()).toBe(2);

    socket.close();
    await waitUntil(() => relay.sockets() === 0);
  }, 15_000);

  it("uploads images to B without changing their bytes", async () => {
    await using harness = await twoServerHarness();
    const proxy = `${harness.a.url}/api/environments/${bId}/proxy`;
    const everyByte = Array.from({ length: 256 }, (_, byte) => byte);
    const images = [
      { type: "image/png", magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
      { type: "image/jpeg", magic: [0xff, 0xd8, 0xff, 0xe0] },
    ];

    for (const { type, magic } of images) {
      const bytes = new Uint8Array([...magic, ...everyByte]);
      const form = new FormData();
      form.append("file", new File([bytes], "shot", { type }));
      const uploads: ReadonlyArray<RequestInit> = [
        { body: form },
        { body: bytes, headers: { "content-type": type } },
      ];

      for (const upload of uploads) {
        const saved = await fetch(`${proxy}/api/attachments`, { method: "POST", ...upload });
        expect(saved.status).toBe(201);
        const attachment = decodeUploadedAttachment(await saved.json());
        expect(attachment).toMatchObject({ mimeType: type, sizeBytes: bytes.byteLength });

        const stored = await fetch(`${proxy}${attachment.url}`);
        expect(stored.headers.get("content-type")).toBe(type);
        expect(new Uint8Array(await stored.arrayBuffer())).toEqual(bytes);
      }
    }
  }, 15_000);

  it("filters local WebSocket events to subscribed worker threads", async () => {
    await using harness = await twoServerHarness();
    const { a } = harness;
    const t1 = "thread-1";
    const t2 = "thread-2";
    const frames: string[] = [];
    const socket = new WebSocket(`${a.url.replace(/^http/, "ws")}/ws`);
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") frames.push(event.data);
    });
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("socket failed")), { once: true });
    });

    const filter: SubscribeFilter = { kind: "workers", threadIds: [ThreadId.make(t1)] };
    socket.send(JSON.stringify({ kind: "subscribe", id: "sub-1", filter }));
    await waitUntil(() =>
      frames.some((frame) => frame.includes('"kind":"response"') && frame.includes("sub-1")),
    );

    const bus = await a.runtime.runPromise(EventBus);
    const threadEvent = (id: string): ServerPushEvent => ({
      kind: "thread.upserted",
      thread: {
        id: ThreadId.make(id),
        projectId: ProjectId.make("project-1"),
        projectName: "Scuttle",
        title: id,
        runtime: "local",
        branch: "main",
        cwd: "/tmp/scuttle",
        modelSelection: {
          providerId: ProviderId.make("claude"),
          providerKind: "claude",
          model: "sonnet",
        },
        runtimeMode: "auto",
        interactionMode: "default",
        status: { kind: "idle" },
        createdAt: "2026-12-16T09:00:00.000Z",
        updatedAt: "2026-12-16T09:00:00.000Z",
      },
    });
    bus.publishSync(threadEvent(t2));
    bus.publishSync(threadEvent(t1));

    await waitUntil(() => frames.some((frame) => frame.includes(t1)));
    expect(frames.some((frame) => frame.includes(t2))).toBeFalse();
    socket.close();
  }, 15_000);
});
