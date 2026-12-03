import { afterEach, describe, expect, it } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import {
  listAgentWorkIssues,
  listIssuesAssignedToAgent,
  listRecentUserIssueActivities,
} from "../../src/services/agent/agentWorkStore.ts";
import {
  type Harness,
  makeHarness,
  MINUTE,
  setEnabled,
  syncNow,
  syncRows,
} from "../support/githubSyncHarness.ts";

const syncEvents = (events: ServerPushEvent[]) =>
  events.flatMap((event) => (event.kind === "github.sync.updated" ? [event.sync.status] : []));

describe("automatic GitHub issue import", () => {
  let h: Harness;
  afterEach(async () => {
    await h.dispose();
  });

  const seed = (count: number, pageSize = 2) => {
    h = makeHarness();
    h.gh.pageSize = pageSize;
    for (let n = 1; n <= count; n += 1) h.gh.add({ number: n, title: `Bug ${n}`, labels: ["bug"] });
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
  };

  it("pages through every open issue and skips pull requests", async () => {
    seed(5);
    h.gh.add({ number: 6, isPullRequest: true, title: "A pull request" });
    const status = await syncNow(h, "p1");
    expect(status.status.kind).toBe("synced");
    const issues = h.issues("a1");
    expect(issues.map((i) => i.key).sort()).toEqual(["GH-1", "GH-2", "GH-3", "GH-4", "GH-5"]);
    const pages = h.gh.listCalls
      .map((call) => /state=open.*page=(\d+)/.exec(call.path)?.[1])
      .filter((page) => page !== undefined);
    expect(pages).toEqual(["1", "2", "3"]);
  });

  it("imports in the issue's own words with a stable GitHub identity", async () => {
    seed(1);
    h.gh.update(1, { body: "Steps to reproduce", labels: ["bug", "p1"] }, "2026-01-02T00:00:00Z");
    await syncNow(h, "p1");
    const issue = h.issues("a1")[0]!;
    expect(issue.title).toBe("Bug 1");
    expect(issue.description).toBe("Steps to reproduce");
    expect(issue.labels).toEqual(["bug", "p1"]);
    expect(issue.state).toBe("backlog");
    expect(issue.assignee).toEqual({ kind: "unassigned" });
    expect(issue.github).toMatchObject({
      host: "github.com",
      owner: "acme",
      repo: "widgets",
      number: 1,
      nodeId: "I_acme_widgets_1",
      remoteState: "open",
    });
    expect(issue.externalUrl).toBe("https://github.com/acme/widgets/issues/1");
  });

  it("keeps one copy per repo on the project's primary agent", async () => {
    seed(3);
    h.agent("a2", "p1", "2026-02-01T00:00:00Z");
    await syncNow(h, "p1");
    expect(h.issues("a1")).toHaveLength(3);
    expect(h.issues("a2")).toHaveLength(0);
    h.advance(10 * MINUTE);
    await syncNow(h, "p1");
    expect(h.issues("a1")).toHaveLength(3);
    expect(syncRows(h, "SELECT id FROM github_issue_links")).toHaveLength(3);
  });

  it("waits for an agent instead of failing when the project has none", async () => {
    h = makeHarness();
    h.gh.add({ number: 1 });
    h.project("p1", "/repo/p1");
    const status = await syncNow(h, "p1");
    expect(status.status.kind).toBe("no-agent");
    expect(h.gh.requests).toHaveLength(0);
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
    h.advance(10 * MINUTE);
    expect((await syncNow(h, "p1")).status.kind).toBe("synced");
    expect(h.issues("a1")).toHaveLength(1);
  });

  it("is silent: no activity, attention, assignment or prompt count for imports", async () => {
    seed(3);
    await syncNow(h, "p1");
    expect(syncRows(h, "SELECT id FROM agent_issue_activities")).toHaveLength(0);
    expect(syncRows(h, "SELECT id FROM turns")).toHaveLength(0);
    expect(syncRows(h, "SELECT needs_attention FROM agents")[0]).toEqual({ needs_attention: 0 });
    expect(h.issues("a1").every((issue) => issue.assignee.kind === "unassigned")).toBe(true);
    expect(listRecentUserIssueActivities(h.db, "a1")).toHaveLength(0);
    expect(listIssuesAssignedToAgent(h.db, "a1")).toHaveLength(0);
    expect(listAgentWorkIssues(h.db, "a1")).toHaveLength(0);
  });

  it("only ever reads from GitHub", async () => {
    seed(3);
    await syncNow(h, "p1");
    h.gh.update(2, { state: "closed" }, "2026-02-01T00:00:00Z");
    h.advance(10 * MINUTE);
    await syncNow(h, "p1");
    expect(h.gh.requests.length).toBeGreaterThan(0);
    expect(h.gh.requests.every((request) => request.method === "GET")).toBe(true);
  });

  it("reports importing counts while paging", async () => {
    seed(5);
    await syncNow(h, "p1");
    const importing = syncEvents(h.events).flatMap((status) =>
      status.kind === "importing" ? [status.imported] : [],
    );
    expect(importing).toEqual([0, 2, 4, 5]);
    const last = syncEvents(h.events).at(-1)!;
    expect(last.kind).toBe("synced");
  });

  it("resumes an interrupted import from the saved page without duplicates", async () => {
    seed(5);
    h.gh.scripted.push({
      match: /state=open.*page=2/,
      status: 502,
      body: { message: "bad gateway" },
    });
    const failed = await syncNow(h, "p1");
    expect(failed.status.kind).toBe("error");
    expect(h.issues("a1")).toHaveLength(2);
    expect(syncRows(h, "SELECT full_cursor, full_imported FROM github_issue_sync")[0]).toEqual({
      full_cursor: "page=2&after=cursor1%3D%3D",
      full_imported: 2,
    });

    await h.restart();
    const before = h.gh.requests.length;
    const done = await syncNow(h, "p1");
    expect(done.status.kind).toBe("synced");
    expect(h.gh.requests.slice(before).find((r) => /state=open/.test(r.path))?.path).toContain(
      "page=2",
    );
    expect(h.issues("a1")).toHaveLength(5);
    expect(syncRows(h, "SELECT id FROM github_issue_links")).toHaveLength(5);
  });

  it("does not repeat work or events when run again with nothing changed", async () => {
    seed(3);
    await syncNow(h, "p1");
    h.events.length = 0;
    h.advance(10 * MINUTE);
    await syncNow(h, "p1");
    expect(h.events.filter((event) => event.kind === "agent.issue.upserted")).toHaveLength(0);
    expect(h.issues("a1")).toHaveLength(3);
  });

  it("keeps imported issues and stops requests when sync is turned off", async () => {
    seed(3);
    await syncNow(h, "p1");
    const off = await setEnabled(h, "p1", false);
    expect(off.status.kind).toBe("off");
    expect(off.enabled).toBe(false);
    const before = h.gh.requests.length;
    h.advance(30 * MINUTE);
    await h.tick(3);
    await syncNow(h, "p1");
    expect(h.gh.requests).toHaveLength(before);
    expect(h.issues("a1")).toHaveLength(3);
    h.advance(10 * MINUTE);
    const on = await setEnabled(h, "p1", true);
    expect(on.enabled).toBe(true);
    await h.tick();
    expect((await h.status("p1")).status.kind).toBe("synced");
  });

  it("marks non-GitHub projects instead of syncing them", async () => {
    h = makeHarness();
    h.project("p1", "/repo/p1", "https://gitlab.com/acme/widgets.git");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
    h.project("p2", "/repo/p2", "https://example.org/acme/widgets.git");
    const status = await syncNow(h, "p1");
    expect(status.status).toEqual({ kind: "not-github", reason: "other-forge" });
    expect(h.gh.requests).toHaveLength(0);
  });
});
