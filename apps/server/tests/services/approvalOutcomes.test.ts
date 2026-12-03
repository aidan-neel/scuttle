import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { PendingApproval } from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  classifyApprovalChoice,
  formatResolvedApprovals,
  listResolvedPermissionApprovals,
  type ResolvedApprovalView,
} from "../../src/services/approvalOutcomes.ts";
import { insertApprovalRow } from "../../src/services/turnRunnerHelpers.ts";

const THREAD = "worker-thread";

const makeDb = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.run("PRAGMA foreign_keys = OFF;");

  return db;
};

const insert = (db: Database, id: string, overrides: Partial<PendingApproval> = {}) =>
  insertApprovalRow(db, {
    id: ApprovalId.make(id),
    threadId: ThreadId.make(THREAD),
    turnId: TurnId.make("turn-1"),
    kind: "permission",
    title: "Approve shell command",
    command: `touch /tmp/${id}`,
    options: [
      { id: "allow", label: "Allow" },
      { id: "deny", label: "Deny" },
    ],
    status: "pending",
    createdAt: `2026-12-03T00:00:0${id.length}.000Z`,
    ...overrides,
  });

const resolve = (db: Database, id: string, optionId: string, dismissed = 0) =>
  db
    .query(
      "UPDATE approvals SET status = 'resolved', selected_option_id = ?, dismissed = ?, resolved_at = '2026-12-03T01:00:00.000Z' WHERE id = ?",
    )
    .run(optionId, dismissed, id);

describe("classifyApprovalChoice", () => {
  it("reads every provider's allow and deny option ids", () => {
    for (const id of ["allow", "accept", "acceptForSession", "allow_once", "allow_always"])
      expect(classifyApprovalChoice(id)).toBe("allowed");
    for (const id of ["deny", "decline", "reject_once", "reject_always"])
      expect(classifyApprovalChoice(id)).toBe("denied");
  });

  it("never guesses allowed for an option id it does not know", () => {
    expect(classifyApprovalChoice("proceed_with_caution")).toBe("unknown");
  });
});

describe("listResolvedPermissionApprovals", () => {
  it("reports answered permission prompts and skips dismissed, swept, pending, and question rows", () => {
    const db = makeDb();
    insert(db, "a");
    resolve(db, "a", "allow");
    insert(db, "bb");
    resolve(db, "bb", "deny");
    insert(db, "ccc");
    resolve(db, "ccc", "__dismissed__", 1);
    insert(db, "dddd");
    db.query("UPDATE approvals SET status = 'resolved' WHERE id = 'dddd'").run();
    insert(db, "eeeee");
    insert(db, "ffffff", { kind: "question" });
    resolve(db, "ffffff", "Yes");
    insert(db, "ggggggg", { options: [{ id: "opt-9", label: "Run it" }] });
    resolve(db, "ggggggg", "opt-9");

    expect(listResolvedPermissionApprovals(db, THREAD)).toEqual([
      {
        title: "Approve shell command",
        command: "touch /tmp/a",
        outcome: "allowed",
        choice: "Allow",
        resolvedAt: "2026-12-03T01:00:00.000Z",
      },
      {
        title: "Approve shell command",
        command: "touch /tmp/bb",
        outcome: "denied",
        choice: "Deny",
        resolvedAt: "2026-12-03T01:00:00.000Z",
      },
      {
        title: "Approve shell command",
        command: "touch /tmp/ggggggg",
        outcome: "unknown",
        choice: "Run it",
        resolvedAt: "2026-12-03T01:00:00.000Z",
      },
    ]);
  });
});

describe("formatResolvedApprovals", () => {
  const approval = (n: number): ResolvedApprovalView => ({
    title: "Approve shell command",
    command: `touch /tmp/${n}`,
    outcome: n % 2 === 0 ? "allowed" : "denied",
    choice: n % 2 === 0 ? "Allow" : "Deny",
    resolvedAt: `2026-12-03T00:00:0${n}.000Z`,
  });

  it("emits nothing when the user answered no prompt", () => {
    expect(formatResolvedApprovals([])).toBeUndefined();
  });

  it("names the outcome, command, and time, and keeps only the latest five", () => {
    const line = formatResolvedApprovals([1, 2, 3, 4, 5, 6, 7].map(approval));

    expect(line).toStartWith("  The user answered this worker's permission prompts: 2 earlier,");
    expect(line).toContain("allowed (Approve shell command: touch /tmp/6) at 2026-12-03T00:00:06");
    expect(line).toContain("denied (Approve shell command: touch /tmp/7)");
    expect(line).not.toContain("touch /tmp/2)");
  });
});
