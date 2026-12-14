import { afterEach, describe, expect, it } from "bun:test";
import { createScuttleApiClient, describeApiError } from "../src/api.ts";

const originalFetch = globalThis.fetch;

const MODEL = { providerId: "claude", providerKind: "claude", model: "claude-opus-5-5" };
const NOW = "2026-12-01T00:00:00Z";

const RESULT = {
  agent: {
    id: "agent-1",
    projectId: "project-1",
    projectName: "scuttle",
    projectPath: "/repo",
    name: "Parser Lead",
    purpose: "Owns the parser",
    primaryThreadId: "thread-1",
    runtime: "local",
    modelSelection: MODEL,
    modelStack: {},
    instructionsMd: "",
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  },
  seededMemories: [
    {
      id: "mem-1",
      agentId: "agent-1",
      category: "context",
      title: "Origin thread goal",
      content: "Goal",
      pinned: true,
      source: "agent",
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  seedSource: "fallback",
};

describe("promoteThreadToAgent", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("posts the input to the thread's promote route and decodes the Bot with its seeded memories", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : String(input));
      calls.push({
        method: init?.method ?? "GET",
        path: url.pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return Response.json(RESULT, { status: 201 });
    }) as typeof fetch;

    const result = await createScuttleApiClient("http://scuttle.test").promoteThreadToAgent(
      "thread-1",
      { name: "Parser Lead", seedFromHistory: true },
    );

    expect(String(result.agent.primaryThreadId)).toBe("thread-1");
    expect(result.seedSource).toBe("fallback");
    expect(result.seededMemories.map((memory) => memory.title)).toEqual(["Origin thread goal"]);
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/threads/thread-1/promote-to-agent",
        body: { name: "Parser Lead", seedFromHistory: true },
      },
    ]);
  });

  it("rejects with the server's reason when the thread cannot be promoted", async () => {
    globalThis.fetch = (async () =>
      Response.json(
        { error: "Stop the running turn before promoting this thread to a Scuttlehead." },
        { status: 409 },
      )) as unknown as typeof fetch;

    const failure = await createScuttleApiClient("http://scuttle.test")
      .promoteThreadToAgent("thread-1", {})
      .catch((error: unknown) => error);

    expect(describeApiError(failure, "fallback")).toContain("Stop the running turn");
  });
});
