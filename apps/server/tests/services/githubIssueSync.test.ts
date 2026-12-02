import { afterEach, describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { AgentId } from "@scuttle/shared/ids";
import { GithubIssueSyncService } from "../../src/services/GithubIssueSyncService.ts";
import {
  type Harness,
  makeHarness,
  makeIssueOps,
  MINUTE,
  syncNow,
} from "../support/githubSyncHarness.ts";

const at = (h: Harness, plusMs = 0) => new Date(h.clock.ms + plusMs).toISOString();

describe("GitHub issue incremental sync", () => {
  let h: Harness;
  afterEach(async () => {
    await h.dispose();
  });

  const seed = (count = 3, options: Parameters<typeof makeHarness>[0] = {}) => {
    h = makeHarness(options);
    for (let n = 1; n <= count; n += 1) h.gh.add({ number: n, title: `Bug ${n}` });
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
  };
  const byNumber = (n: number) => h.issues("a1").find((issue) => issue.github?.number === n)!;
  const nextRun = async (minutes = 6) => {
    h.advance(minutes * MINUTE);
    await h.tick();
  };

  it("asks cheaply with an ETag and fetches changes only when the repo changed", async () => {
    seed();
    await syncNow(h, "p1");
    await nextRun();
    const afterFirstProbe = h.gh.requests.length;
    await nextRun();
    const probe = h.gh.requests.slice(afterFirstProbe);
    expect(probe).toHaveLength(1);
    expect(probe[0]!.path).toContain("per_page=1");
    expect(probe[0]!.ifNoneMatch).not.toBeNull();
    expect(h.gh.requests.some((request) => request.path.includes("since="))).toBe(false);

    h.advance(MINUTE);
    h.gh.update(2, { title: "Bug 2 renamed" }, at(h));
    await nextRun();
    const sinceCalls = h.gh.requests.filter((request) => request.path.includes("since="));
    expect(sinceCalls).toHaveLength(1);
    expect(sinceCalls[0]!.path).toContain("state=all");
    expect(byNumber(2).title).toBe("Bug 2 renamed");
  });

  it("re-reads an overlap window so an update at the edge is not missed", async () => {
    seed();
    await syncNow(h, "p1");
    h.advance(MINUTE);
    h.gh.update(3, { title: "Edited just before the last run ended" }, at(h, -4 * MINUTE));
    await nextRun();
    expect(byNumber(3).title).toBe("Edited just before the last run ended");
  });

  it("picks up issues opened after the first import", async () => {
    seed(2);
    await syncNow(h, "p1");
    h.advance(MINUTE);
    h.gh.add({ number: 9, title: "Brand new", updatedAt: at(h) });
    await nextRun();
    expect(byNumber(9).title).toBe("Brand new");
    expect(h.issues("a1")).toHaveLength(3);
  });

  it("never imports an issue that is already closed on GitHub", async () => {
    seed(1);
    await syncNow(h, "p1");
    h.advance(MINUTE);
    h.gh.add({ number: 5, state: "closed", updatedAt: at(h) });
    await nextRun();
    expect(h.issues("a1")).toHaveLength(1);
  });

  describe("edits on both sides", () => {
    it("follows GitHub for fields the user never touched", async () => {
      seed(1);
      await syncNow(h, "p1");
      h.gh.update(1, { title: "Renamed", body: "New body", labels: ["a"] }, at(h, MINUTE));
      await nextRun();
      expect(byNumber(1)).toMatchObject({
        title: "Renamed",
        description: "New body",
        labels: ["a"],
      });
      expect(byNumber(1).github?.remote).toBeUndefined();
    });

    it("keeps a local edit and exposes GitHub's differing version", async () => {
      seed(1);
      await syncNow(h, "p1");
      const ops = makeIssueOps(h);
      const id = byNumber(1).id;
      await Effect.runPromise(
        ops.update(AgentId.make("a1"), id, { title: "My title", actor: "user" }),
      );
      expect(byNumber(1).github?.remote).toEqual({ title: "Bug 1" });

      h.gh.update(1, { title: "GitHub title", body: "GitHub body" }, at(h, MINUTE));
      await nextRun();
      const issue = byNumber(1);
      expect(issue.title).toBe("My title");
      expect(issue.description).toBe("GitHub body");
      expect(issue.github?.remote).toEqual({ title: "GitHub title" });
    });

    it("lets the user take GitHub's version for chosen fields", async () => {
      seed(1);
      await syncNow(h, "p1");
      const ops = makeIssueOps(h);
      const id = byNumber(1).id;
      await Effect.runPromise(
        ops.update(AgentId.make("a1"), id, { title: "My title", labels: ["mine"], actor: "user" }),
      );
      h.gh.update(1, { title: "GitHub title", labels: ["theirs"] }, at(h, MINUTE));
      await nextRun();
      expect(Object.keys(byNumber(1).github?.remote ?? {}).sort()).toEqual(["labels", "title"]);

      const accepted = await h.run(
        Effect.gen(function* () {
          const service = yield* GithubIssueSyncService;
          return yield* service.acceptGithubVersion(AgentId.make("a1"), id, { fields: ["title"] });
        }),
      );
      expect(accepted.title).toBe("GitHub title");
      expect(accepted.labels).toEqual(["mine"]);
      expect(accepted.github?.remote).toEqual({ labels: ["theirs"] });
    });

    it("never overwrites the Scuttle-owned fields", async () => {
      seed(1);
      await syncNow(h, "p1");
      const ops = makeIssueOps(h);
      const id = byNumber(1).id;
      await Effect.runPromise(
        ops.update(AgentId.make("a1"), id, {
          state: "in_progress",
          priority: "urgent",
          actor: "user",
        }),
      );
      h.gh.update(1, { title: "Changed upstream" }, at(h, MINUTE));
      await nextRun();
      expect(byNumber(1)).toMatchObject({ state: "in_progress", priority: "urgent" });
    });
  });

  describe("close and reopen", () => {
    it("moves a closed issue to done, or to canceled when not planned", async () => {
      seed(2);
      await syncNow(h, "p1");
      h.gh.update(1, { state: "closed", stateReason: "completed" }, at(h, MINUTE));
      h.gh.update(2, { state: "closed", stateReason: "not_planned" }, at(h, MINUTE));
      await nextRun();
      expect(byNumber(1)).toMatchObject({ state: "done" });
      expect(byNumber(1).github).toMatchObject({ remoteState: "closed", closeReason: "completed" });
      expect(byNumber(2).state).toBe("canceled");
    });

    it("reopens to todo only when the state is still the one the close set", async () => {
      seed(2);
      await syncNow(h, "p1");
      h.gh.update(1, { state: "closed", stateReason: "completed" }, at(h, MINUTE));
      h.gh.update(2, { state: "closed", stateReason: "completed" }, at(h, MINUTE));
      await nextRun();
      const ops = makeIssueOps(h);
      await Effect.runPromise(
        ops.update(AgentId.make("a1"), byNumber(2).id, { state: "in_review", actor: "user" }),
      );
      h.advance(MINUTE);
      h.gh.update(1, { state: "open" }, at(h));
      h.gh.update(2, { state: "open" }, at(h));
      await nextRun();
      expect(byNumber(1).state).toBe("todo");
      expect(byNumber(2).state).toBe("in_review");
      expect(byNumber(1).github?.remoteState).toBe("open");
    });

    it("leaves an issue the user already finished alone when GitHub closes and reopens it", async () => {
      seed(1);
      await syncNow(h, "p1");
      const ops = makeIssueOps(h);
      await Effect.runPromise(
        ops.update(AgentId.make("a1"), byNumber(1).id, { state: "done", actor: "user" }),
      );
      h.gh.update(1, { state: "closed", stateReason: "not_planned" }, at(h, MINUTE));
      await nextRun();
      expect(byNumber(1).state).toBe("done");
      h.gh.update(1, { state: "open" }, at(h, 8 * MINUTE));
      await nextRun();
      expect(byNumber(1).state).toBe("done");
    });
  });

  describe("deleted and transferred issues", () => {
    it("marks them gone without touching local data, found by a full pass", async () => {
      seed(4);
      await syncNow(h, "p1");
      const ops = makeIssueOps(h);
      await Effect.runPromise(
        ops.addComment(AgentId.make("a1"), byNumber(2).id, { body: "my note", actor: "user" }),
      );
      h.gh.deleted.add(2);
      h.gh.transferred.set(3, "other/repo");
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      expect(byNumber(2).github?.gone?.reason).toBe("deleted");
      expect(byNumber(3).github?.gone?.reason).toBe("transferred");
      expect(byNumber(4).github?.gone).toBeUndefined();
      expect(h.issues("a1")).toHaveLength(4);
      expect(byNumber(2)).toMatchObject({ title: "Bug 2", state: "backlog", commentCount: 1 });
      const status = await h.status("p1");
      expect(status.status).toMatchObject({ kind: "synced", goneCount: 2, openCount: 2 });
    });

    it("runs a full reconcile pass on its own every few hours", async () => {
      seed(2);
      await syncNow(h, "p1");
      h.gh.deleted.add(1);
      await nextRun(60);
      expect(byNumber(1).github?.gone).toBeUndefined();
      await nextRun(6 * 60);
      expect(byNumber(1).github?.gone?.reason).toBe("deleted");
    });
  });

  describe("identity", () => {
    it("never overwrites another repo's issue when the remote changes", async () => {
      seed(1);
      await syncNow(h, "p1");
      const original = byNumber(1);
      h.gh.owner = "other";
      h.gh.repo = "thing";
      h.gh.issues.clear();
      h.gh.add({ number: 1, title: "Other repo issue" });
      h.remotes.set("/repo/p1", "git@github.com:other/thing.git");
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      const all = h.issues("a1");
      expect(all).toHaveLength(2);
      const mine = all.find((issue) => issue.id === original.id)!;
      expect(mine.title).toBe("Bug 1");
      expect(mine.github).toMatchObject({ owner: "acme", repo: "widgets" });
      const other = all.find((issue) => issue.id !== original.id)!;
      expect(other.github).toMatchObject({ owner: "other", repo: "thing", number: 1 });
      expect(other.key).not.toBe(original.key);

      h.gh.owner = "acme";
      h.gh.repo = "widgets";
      h.gh.issues.clear();
      h.gh.add({ number: 1, title: "Bug 1" });
      h.remotes.set("/repo/p1", "https://github.com/acme/widgets.git");
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      expect(h.issues("a1")).toHaveLength(2);
    });

    it("treats a recreated repo's reused number as a different issue", async () => {
      seed(1);
      await syncNow(h, "p1");
      const original = byNumber(1);
      h.gh.issues.clear();
      h.gh.add({ number: 1, nodeId: "I_new_one", title: "Fresh start" });
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      const all = h.issues("a1");
      expect(all).toHaveLength(2);
      expect(all.find((issue) => issue.id === original.id)?.github?.gone?.reason).toBe("replaced");
      expect(all.find((issue) => issue.id !== original.id)?.title).toBe("Fresh start");
    });

    it("does not bring back an issue the user deleted", async () => {
      seed(2);
      await syncNow(h, "p1");
      const ops = makeIssueOps(h);
      await Effect.runPromise(ops.remove(AgentId.make("a1"), byNumber(1).id));
      h.gh.update(1, { title: "Updated after deletion" }, at(h, MINUTE));
      await nextRun();
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      expect(h.issues("a1").map((issue) => issue.github?.number)).toEqual([2]);
    });

    it("drops the dismissal marker when an agent is removed so the repo can re-import", async () => {
      seed(1);
      await syncNow(h, "p1");
      h.db.prepare("DELETE FROM agents WHERE id = 'a1'").run();
      expect(
        h.db.query("SELECT issue_id FROM github_issue_links WHERE issue_id IS NULL").all(),
      ).toHaveLength(1);
      h.agent("a2", "p1", "2026-03-01T00:00:00Z");
      h.advance(10 * MINUTE);
      await syncNow(h, "p1");
      expect(h.issues("a2")).toHaveLength(1);
    });
  });
});
