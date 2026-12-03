import { omitUndefined } from "@scuttle/shared/object";
import type { StackScopeKind } from "@/components/settings/ModelStackSection.tsx";

interface SettingsSearch {
  scope?: StackScopeKind;
  projectId?: string;
  agentId?: string;
}

const parseScope = (value: unknown): StackScopeKind | undefined =>
  value === "global" || value === "project" || value === "agent" ? value : undefined;

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

export const parseSettingsSearch = (search: Record<string, unknown>): SettingsSearch =>
  omitUndefined({
    scope: parseScope(search["scope"]),
    projectId: optionalString(search["projectId"]),
    agentId: optionalString(search["agentId"]),
  });
