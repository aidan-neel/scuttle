import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";

const DROP_GOVERNANCE = `DROP INDEX IF EXISTS idx_approvals_policy;
  ALTER TABLE approvals DROP COLUMN policy_json;
  ALTER TABLE approvals DROP COLUMN budget_json;`;
const DROP_SLOTS = "DROP TABLE worktree_slots; DROP TABLE project_worktree_hooks;";
const DROP_PROOFS =
  "DROP TABLE review_proofs; DROP TABLE review_dismissals; DROP TABLE quota_handoffs;";

const missingFrom = (db: Database) => {
  const columns = db
    .query<{ readonly name: string }, []>("PRAGMA table_info(approvals)")
    .all()
    .map(({ name }) => name);
  const tables = db
    .query<{ readonly name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map(({ name }) => name);
  return [
    ...["policy_json", "budget_json"].filter((name) => !columns.includes(name)),
    ...[
      "worktree_slots",
      "project_worktree_hooks",
      "review_proofs",
      "review_dismissals",
      "quota_handoffs",
    ].filter((name) => !tables.includes(name)),
  ];
};

describe("upgrades to v27", () => {
  it.each([
    ["v24", 24, DROP_GOVERNANCE + DROP_SLOTS + DROP_PROOFS],
    ["a v25 with only governance", 25, DROP_SLOTS + DROP_PROOFS],
    ["a v25 with only worktree slots", 25, DROP_GOVERNANCE + DROP_PROOFS],
    ["a v25 with only proofs", 25, DROP_GOVERNANCE + DROP_SLOTS],
    ["v26", 26, DROP_PROOFS],
  ])("adds what %s lacks, once", (_name, version, drop) => {
    using db = new Database(":memory:");
    applyScuttleMigrations(db);
    db.exec(`${drop} PRAGMA user_version = ${version};`);
    expect(missingFrom(db)).not.toEqual([]);

    expect(applyScuttleMigrations(db)).toBe(true);
    expect(missingFrom(db)).toEqual([]);
    expect(applyScuttleMigrations(db)).toBe(false);
  });
});
