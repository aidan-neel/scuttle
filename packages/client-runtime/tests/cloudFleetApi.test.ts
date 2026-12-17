import { afterEach, describe, expect, it } from "bun:test";
import { createScuttleCloudFleetApi } from "../src/cloudFleetApi.ts";

const originalFetch = globalThis.fetch;
const now = "2026-12-06T00:00:00.000Z";
const modelSelection = { providerId: "claude", providerKind: "claude", model: "claude-sonnet-4-5" };
const common = {
  runtime: "local",
  modelSelection,
  cloudProjectId: null,
  projectName: "scuttle",
  environmentId: null,
  environmentName: null,
  cwd: "/repo",
  bindingVersion: 1,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
};

const THREAD = {
  ...common,
  id: "thread-1",
  title: "After",
  branch: "main",
  runtimeMode: "approval-required",
  interactionMode: "default",
  status: "idle",
  settledAt: null,
  activeSummary: null,
  agentId: null,
  pinnedAt: null,
  archivedAt: null,
  unreadAt: null,
  handoffs: [],
};

const AGENT = {
  ...common,
  id: "agent-1",
  name: "Ada",
  identiconStyle: null,
  purpose: "Ship it",
  instructionsMd: "",
  modelStack: {},
  useGlobalContext: true,
  checkInIntervalMinutes: null,
  lastCheckInAt: null,
  lastSummary: null,
  pinned: true,
  needsAttention: false,
  primaryThreadId: "thread-1",
  scratchpad: null,
  memories: [],
  issues: [],
};

describe("createScuttleCloudFleetApi metadata mutations", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("patches threads and agents and deletes them with the expected routes", async () => {
    const calls: Array<{ readonly method: string; readonly path: string; readonly body: unknown }> =
      [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : String(input));
      calls.push({
        method: init?.method ?? "GET",
        path: url.pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      if (url.pathname.includes("/agents/")) return Response.json(AGENT);
      if (url.pathname.includes("/threads/")) {
        if (init?.method === "GET") return Response.json({ thread: THREAD, turns: [] });
        return Response.json(THREAD);
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    }) as typeof fetch;

    const api = createScuttleCloudFleetApi("http://scuttle.test");
    expect(
      await api.updateCloudThread("thread-1", { title: "After", settledAt: null }),
    ).toMatchObject({ id: "thread-1", title: "After" });
    await api.deleteCloudThread("thread-1");
    expect(await api.updateCloudAgent("agent-1", { name: "Ada", pinned: true })).toMatchObject({
      id: "agent-1",
      name: "Ada",
    });
    await api.deleteCloudAgent("agent-1");

    expect(calls).toEqual([
      {
        method: "PATCH",
        path: "/api/cloud/threads/thread-1",
        body: { title: "After", settledAt: null },
      },
      { method: "DELETE", path: "/api/cloud/threads/thread-1", body: undefined },
      {
        method: "PATCH",
        path: "/api/cloud/agents/agent-1",
        body: { name: "Ada", pinned: true },
      },
      { method: "DELETE", path: "/api/cloud/agents/agent-1", body: undefined },
    ]);
  });
});
