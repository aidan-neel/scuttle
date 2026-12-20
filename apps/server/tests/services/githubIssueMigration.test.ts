import { afterEach, describe, expect, it } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  type Harness,
  makeHarness,
  MINUTE,
  syncNow,
  syncRows,
} from "../support/githubSyncHarness.ts";

const insertLegacy = (
  h: Harness,
  input: {
    id: string;
    agent: string;
    key: string;
    url: string | null;
    title?: string;
    createdAt?: string;
  },
) => {
  const now = input.createdAt ?? "2026-01-01T00:00:00Z";
  h.db
    .prepare(
      `INSERT INTO agent_issues (id, agent_id, key, title, description, labels_json, external_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'old body', '["bug"]', ?, ?, ?)`,
    )
    .run(input.id, input.agent, input.key, input.title ?? "Legacy title", input.url, now, now);
};

const resetToPreFeatureSchema = (h: Harness) => {
  h.db.run("DROP TABLE github_issue_links");
  h.db.run("DROP TABLE github_issue_sync");
  h.db.run("DELETE FROM scuttle_meta WHERE key LIKE 'github_issue%'");
};

describe("GitHub issue migration on a populated database", () => {
  let h: Harness;
  afterEach(async () => {
    await h.dispose();
  });

  const seed = () => {
    h = makeHarness();
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
    h.agent("a2", "p1", "2026-02-01T00:00:00Z");
    insertLegacy(h, {
      id: "i17",
      agent: "a1",
      key: "GH-17",
      url: "https://github.com/Acme/Widgets/issues/17",
    });
    insertLegacy(h, {
      id: "i17b",
      agent: "a2",
      key: "GH-17",
      url: "https://github.com/acme/widgets/issues/17",
    });
    insertLegacy(h, {
      id: "i18",
      agent: "a1",
      key: "GH-18",
      url: "https://github.com/acme/widgets/issues/19",
    });
    insertLegacy(h, { id: "i19", agent: "a1", key: "GH-19", url: null });
    insertLegacy(h, {
      id: "gl5",
      agent: "a1",
      key: "GL-5",
      url: "https://gitlab.com/acme/widgets/-/issues/5",
    });
    insertLegacy(h, { id: "loc", agent: "a1", key: "WIDG-1", url: null });
    resetToPreFeatureSchema(h);
    applyScuttleMigrations(h.db);
  };

  it("links old GH- rows only when the repo is certain, keeping one link per issue", () => {
    seed();
    const links = syncRows(
      h,
      "SELECT issue_id, host, owner, repo, number FROM github_issue_links ORDER BY issue_id",
    );
    expect(links).toEqual([
      { issue_id: "i17", host: "github.com", owner: "acme", repo: "widgets", number: 17 },
    ]);
    expect(syncRows(h, "SELECT id FROM agent_issues")).toHaveLength(6);
  });

  it("is safe to run again", () => {
    seed();
    applyScuttleMigrations(h.db);
    applyScuttleMigrations(h.db);
    expect(syncRows(h, "SELECT id FROM github_issue_links")).toHaveLength(1);
    expect(syncRows(h, "SELECT title FROM agent_issues WHERE id = 'i17'")).toEqual([
      { title: "Legacy title" },
    ]);
  });

  it("leaves rows that fail the check working as ordinary issues", () => {
    seed();
    const unlinked = h.issues("a1").filter((issue) => issue.github === undefined);
    expect(unlinked.map((issue) => issue.key).sort()).toEqual(["GH-18", "GH-19", "GL-5", "WIDG-1"]);
    expect(h.issues("a2")[0]?.key).toBe("GH-17");
  });

  it("updates a linked legacy row in place instead of importing a duplicate", async () => {
    seed();
    h.gh.add({ number: 17, title: "Renamed upstream", updatedAt: "2026-05-01T00:00:00Z" });
    await syncNow(h, "p1");
    const copies = h.issues("a1").filter((issue) => issue.github?.number === 17);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ id: "i17", key: "GH-17", title: "Renamed upstream" });
    expect(h.issues("a2")).toHaveLength(1);
    h.advance(10 * MINUTE);
    await syncNow(h, "p1");
    expect(h.issues("a1").filter((issue) => issue.github?.number === 17)).toHaveLength(1);
  });

  it("keeps a local edit made to a legacy row before the migration", async () => {
    h = makeHarness();
    h.project("p1", "/repo/p1");
    h.agent("a1", "p1", "2026-01-01T00:00:00Z");
    insertLegacy(h, {
      id: "i17",
      agent: "a1",
      key: "GH-17",
      url: "https://github.com/acme/widgets/issues/17",
      title: "My own wording",
    });
    h.db.run("UPDATE agent_issues SET updated_at = '2026-03-01T00:00:00Z' WHERE id = 'i17'");
    resetToPreFeatureSchema(h);
    applyScuttleMigrations(h.db);
    h.gh.add({ number: 17, title: "Upstream wording", body: "old body", labels: ["bug"] });
    await syncNow(h, "p1");
    const issue = h.issues("a1")[0]!;
    expect(issue.title).toBe("My own wording");
    expect(issue.github?.remote).toEqual({ title: "Upstream wording" });
  });

  it("creates the tables on a fresh database and keeps the schema version", () => {
    h = makeHarness();
    expect(
      syncRows(
        h,
        "SELECT name FROM sqlite_master WHERE name LIKE 'github_issue_%' AND type = 'table'",
      ).length,
    ).toBe(2);
    expect(syncRows(h, "PRAGMA user_version")[0]).toEqual({ user_version: 11 });
  });
});
