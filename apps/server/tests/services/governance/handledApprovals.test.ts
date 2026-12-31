import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { PolicyDecision } from "@scuttle/contracts";
import { applyScuttleMigrations } from "../../../src/persistence/migrations.ts";
import { updateGovernanceSettings } from "../../../src/services/governance/governanceStore.ts";
import { readHandledApprovals } from "../../../src/services/governance/handledApprovals.ts";

const NOW = Date.parse("2026-12-31T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

const makeDb = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.run("PRAGMA foreign_keys = OFF");
  let next = 0;
  const add = (
    policy: Pick<PolicyDecision, "verdict" | "layer" | "ruleId"> | null,
    { status = "resolved", hoursAgo = 1 } = {},
  ) =>
    db
      .query(
        `INSERT INTO approvals (id, thread_id, turn_id, kind, title, options_json, status, created_at, policy_json)
         VALUES (?, 't', 'u', 'permission', 'Run', '[]', ?, ?, ?)`,
      )
      .run(
        `a${(next += 1)}`,
        status,
        new Date(NOW - hoursAgo * HOUR).toISOString(),
        policy === null ? null : JSON.stringify({ ...policy, reason: "" }),
      );
  return { db, add };
};

const ROUTINE = { verdict: "allow", layer: "builtin", ruleId: "builtin.routine-command" } as const;
const PUSH = { verdict: "deny", layer: "floor", ruleId: "floor.force-push" } as const;

describe("requests answered by rules", () => {
  it("counts what auto mode allowed or blocked in the last day, busiest rule first", () => {
    const { db, add } = makeDb();
    add(PUSH);
    add(ROUTINE);
    add(ROUTINE);
    add(ROUTINE, { hoursAgo: 25 });

    expect(readHandledApprovals(db, NOW)).toEqual({
      count: 3,
      rules: [
        { label: "Routine commands", count: 2 },
        { label: "Blocked force pushes", count: 1 },
      ],
    });
  });

  it("leaves out what the user answered", () => {
    const { db, add } = makeDb();
    add(null);
    add({ verdict: "ask", layer: "builtin", ruleId: "builtin.network" });
    add({ verdict: "ask", layer: "builtin", ruleId: "builtin.network" }, { status: "pending" });

    expect(readHandledApprovals(db, NOW)).toEqual({ count: 0, rules: [] });
  });

  it("names a user rule by its pattern, and says when it is gone", () => {
    const { db, add } = makeDb();
    updateGovernanceSettings(db, {
      rules: [{ id: "mine", verdict: "allow", match: { kind: "command", pattern: "make *" } }],
    });
    add({ verdict: "allow", layer: "user", ruleId: "mine" });
    add({ verdict: "allow", layer: "user", ruleId: "old" });

    expect(
      readHandledApprovals(db, NOW)
        .rules.map((rule) => rule.label)
        .toSorted(),
    ).toEqual(["Deleted rules", "make *"]);
  });
});
