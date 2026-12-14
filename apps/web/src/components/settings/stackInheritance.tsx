import type { ModelTierSource } from "@scuttle/contracts";

export type StackScopeKind = "global" | "project" | "agent";

export const inheritedSourceLabel = (
  source: ModelTierSource,
  scopeKind: StackScopeKind,
  projectName?: string,
): string | null => {
  if (source === scopeKind) return null;
  if (source === "global") return "Global";
  if (source === "project") return projectName ?? "Project";
  return "Head";
};

export function InheritedChip({ source }: { readonly source: string }) {
  return (
    <span
      title={"Inherited from " + source}
      className="inline-flex h-[1.125rem] max-w-28 shrink-0 items-center rounded-chip bg-fg/6 px-1.5 text-meta text-fg-muted"
    >
      <span className="truncate">{source}</span>
    </span>
  );
}
