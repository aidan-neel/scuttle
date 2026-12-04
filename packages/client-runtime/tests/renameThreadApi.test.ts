import { afterEach, describe, expect, it } from "bun:test";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { createScuttleApiClient } from "../src/api.ts";

const originalFetch = globalThis.fetch;

const THREAD = {
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  projectName: "scuttle",
  title: "Database groundwork",
  runtime: "local",
  branch: "main",
  cwd: "/repo",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

describe("renameThread", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("posts the title to the thread's rename route and decodes the renamed thread", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : String(input));
      calls.push({
        method: init?.method ?? "GET",
        path: url.pathname,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return Response.json(THREAD);
    }) as typeof fetch;

    const thread = await createScuttleApiClient("http://scuttle.test").renameThread("thread-1", {
      title: "Database groundwork",
    });

    expect(thread.title).toBe("Database groundwork");
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/api/threads/thread-1/rename",
        body: { title: "Database groundwork" },
      },
    ]);
  });

  it("surfaces the server's validation error", async () => {
    globalThis.fetch = (async (_input: string | URL | Request, _init?: RequestInit) =>
      Response.json({ error: "Title must not be empty." }, { status: 400 })) as typeof fetch;

    await expect(
      createScuttleApiClient("http://scuttle.test").renameThread("thread-1", { title: "" }),
    ).rejects.toThrow();
  });
});
