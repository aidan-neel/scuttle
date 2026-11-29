import type { Database } from "bun:sqlite";

interface RosterRow {
  readonly id: string;
  readonly name: string;
  readonly purpose: string;
}

const PURPOSE_LIMIT = 160;

export const ROSTER_HEADING =
  "Other agents in this project (live roster, authoritative over anything memories say about agents):";

export const formatAgentRoster = (
  db: Database,
  agent: { readonly id: string; readonly projectId: string },
): string => {
  const rows = db
    .query<RosterRow, [string, string]>(
      "SELECT id, name, purpose FROM agents WHERE project_id = ? AND id <> ? ORDER BY name COLLATE NOCASE, id",
    )
    .all(agent.projectId, agent.id);
  const lines =
    rows.length === 0
      ? ["- none"]
      : rows.map((row) => {
          const purpose = row.purpose.trim();
          const summary =
            purpose.length > PURPOSE_LIMIT ? `${purpose.slice(0, PURPOSE_LIMIT - 3)}...` : purpose;
          return `- ${row.name} (${row.id})${summary.length > 0 ? `: ${summary}` : ""}`;
        });
  return [ROSTER_HEADING, ...lines].join("\n");
};
