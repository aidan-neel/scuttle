import type { AgentIssuePriority } from "@scuttle/contracts";
import type { IssuePresetFilter } from "./issueMeta.ts";

export type IssueScope = Extract<IssuePresetFilter, "assigned_to_me" | "created_by_me">;

export interface IssueFilters {
  readonly scope: IssueScope | null;
  readonly agentId: string | null;
  readonly priority: AgentIssuePriority | null;
}

export const ISSUE_SCOPES: ReadonlyArray<{ readonly id: IssueScope; readonly label: string }> = [
  { id: "assigned_to_me", label: "Assigned to me" },
  { id: "created_by_me", label: "Created by me" },
];

/** The scope a preset stands for, or null when one of the header tabs covers it. */
export const scopeOfPreset = (preset: IssuePresetFilter): IssueScope | null =>
  ISSUE_SCOPES.find((scope) => scope.id === preset)?.id ?? null;
