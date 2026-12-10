import { afterEach, describe, expect, it } from "bun:test";
import { handleGithubIssueApiRequest } from "../../src/githubIssueRoutes.ts";
import { type Harness, makeHarness, syncNow } from "../support/githubSyncHarness.ts";

describe("GitHub issue sync routes", () => {
  let h: Harness;
  afterEach(async () => {
    await h.dispose();
  });

  const call = async (method: string, path: string, body?: unknown) => {
    const request = new Request(`http://127.0.0.1${path}`, {
      method,
      ...(body !== undefined
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
    const response = await h.run(handleGithubIssueApiRequest(request, new URL(request.url)));
    return response === null
      ? null
      : { status: response.status, json: JSON.parse(await response.text()) };
  };

  const seed = () => {
    h = makeHarness();
    h.gh.add({ number: 1, title: "Bug 1" });
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
  };

  it("lists, reads, toggles and syncs a project", async () => {
    seed();
    const synced = await call("POST", "/api/projects/p1/github-issues/sync");
    expect(synced?.status).toBe(200);
    expect(synced?.json).toMatchObject({
      projectId: "p1",
      enabled: true,
      status: { kind: "synced" },
    });

    const off = await call("PATCH", "/api/projects/p1/github-issues/sync", { enabled: false });
    expect(off?.json).toMatchObject({ enabled: false, status: { kind: "off" } });
    expect((await call("GET", "/api/projects/p1/github-issues/sync"))?.json.status.kind).toBe(
      "off",
    );
    const all = await call("GET", "/api/github-issues/sync");
    expect(all?.json).toHaveLength(1);
  });

  it("rejects a bad body and an unknown project", async () => {
    seed();
    expect(
      (await call("PATCH", "/api/projects/p1/github-issues/sync", { enabled: "yes" }))?.status,
    ).toBe(400);
    expect((await call("GET", "/api/projects/nope/github-issues/sync"))?.status).toBe(404);
  });

  it("accepts GitHub's version over HTTP and rejects unlinked issues", async () => {
    seed();
    await syncNow(h, "p1");
    const id = h.issues("a1")[0]!.id;
    h.db.prepare("UPDATE agent_issues SET title = 'Local' WHERE id = ?").run(id);
    expect(h.issues("a1")[0]?.github?.remote).toEqual({ title: "Bug 1" });
    const accepted = await call("POST", `/api/agents/a1/issues/${id}/github/accept`, {
      fields: ["title"],
    });
    expect(accepted?.json).toMatchObject({ title: "Bug 1" });
    expect((await call("POST", "/api/agents/a1/issues/missing/github/accept", {}))?.status).toBe(
      404,
    );
  });

  it("leaves other paths to the rest of the API", async () => {
    seed();
    expect(await call("GET", "/api/agents")).toBeNull();
  });
});
