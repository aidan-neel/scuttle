import type { Database } from "bun:sqlite";
import type { HandledApprovals } from "@scuttle/contracts";
import { readGovernanceSettings } from "./governanceStore.ts";

const WINDOW_MS = 24 * 60 * 60 * 1000;

const RULE_LABELS: Readonly<Record<string, string>> = {
  "builtin.routine-command": "Routine commands",
  "builtin.scuttle-tool": "Scuttle tools",
  "builtin.workspace-edit": "Edits in the workspace",
  "builtin.read-tool": "Reads and searches",
  "floor.force-push": "Blocked force pushes",
  "floor.hard-reset": "Blocked hard resets",
  "floor.delete-branch": "Blocked branch deletions",
  "floor.repo-delete": "Blocked repository deletions",
  "floor.cloud-delete": "Blocked cloud deletions",
  "floor.dns-exfil": "Blocked DNS uploads",
  "floor.network-exfil": "Blocked secret uploads",
  "floor.empty-variable-wipe": "Blocked unsafe deletions",
  "floor.disk-write": "Blocked disk writes",
};

interface HandledRow {
  readonly rule_id: string;
  readonly layer: string;
  readonly count: number;
}

/** What auto mode answered by itself in the last day, grouped by the rule that answered. */
export const readHandledApprovals = (db: Database, nowMs = Date.now()): HandledApprovals => {
  const patterns = new Map(
    readGovernanceSettings(db).rules.map((rule) => [rule.id, rule.match.pattern]),
  );
  const labelOf = ({ rule_id, layer }: HandledRow) =>
    layer === "user"
      ? (patterns.get(rule_id) ?? "Deleted rules")
      : (RULE_LABELS[rule_id] ?? "Other rules");

  const counts = new Map<string, number>();
  for (const row of db
    .query<HandledRow, [string]>(
      `SELECT json_extract(policy_json, '$.ruleId') AS rule_id,
              json_extract(policy_json, '$.layer') AS layer, COUNT(*) AS count
       FROM approvals
       WHERE policy_json IS NOT NULL AND created_at >= ? AND status = 'resolved'
         AND json_extract(policy_json, '$.verdict') <> 'ask'
       GROUP BY 1, 2`,
    )
    .all(new Date(nowMs - WINDOW_MS).toISOString())) {
    const label = labelOf(row);
    counts.set(label, (counts.get(label) ?? 0) + row.count);
  }

  const rules = [...counts]
    .map(([label, count]) => ({ label, count }))
    .toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { count: rules.reduce((sum, rule) => sum + rule.count, 0), rules };
};
