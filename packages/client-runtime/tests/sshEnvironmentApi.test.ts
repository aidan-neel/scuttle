import { afterEach, expect, it } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import { createScuttleSshEnvironmentApi } from "../src/sshEnvironmentApi.ts";

const originalFetch = globalThis.fetch;
const ID = EnvironmentId.make("ssh_1");
const HOST = { label: "Devbox", target: "dev@devbox" };
const CONFIG_HOST = { alias: "devbox", address: "dev@10.0.0.5" };
const ENVIRONMENT = {
  environment: {
    id: ID,
    name: "Devbox",
    hostname: "devbox.lan",
    os: "linux",
    arch: "x64",
    scuttleVersion: "0.9.7",
    status: "online",
    localServer: "up",
    lastSeenAt: null,
    createdAt: "2026-12-07T00:00:00.000Z",
  },
  ssh: HOST,
  state: { kind: "connected", rttMs: 3 },
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

it("calls one route per operation and decodes each reply", async () => {
  const calls: Array<readonly [string, unknown]> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push([`${method} ${String(input).replace("http://host:1", "")}`, init?.body]);
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (String(input).endsWith("/config-hosts")) return Response.json({ hosts: [CONFIG_HOST] });
    return Response.json(method === "GET" ? { environments: [ENVIRONMENT] } : ENVIRONMENT);
  }) as typeof fetch;
  const api = createScuttleSshEnvironmentApi("http://host:1");

  expect((await api.list()).environments[0]?.state).toEqual({ kind: "connected", rttMs: 3 });
  expect((await api.configHosts()).hosts).toEqual([CONFIG_HOST]);
  expect((await api.add(HOST)).environment.id).toBe(ID);
  await api.update(ID, HOST);
  await api.reconnect(ID);
  await api.remove(ID);

  const body = JSON.stringify(HOST);
  expect(calls).toEqual([
    ["GET /api/ssh-environments", undefined],
    ["GET /api/ssh-environments/config-hosts", undefined],
    ["POST /api/ssh-environments", body],
    ["PUT /api/ssh-environments/ssh_1", body],
    ["POST /api/ssh-environments/ssh_1/reconnect", undefined],
    ["DELETE /api/ssh-environments/ssh_1", undefined],
  ]);
});
