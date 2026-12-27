import type { GitBranchInfo } from "@scuttle/contracts";
import { useId } from "react";
import { cn } from "@/lib/utils.ts";
import { DIALOG_FIELD } from "./dialogField.ts";
import { branchDefaults } from "./newReviewDraft.ts";

function RefInput({
  label,
  value,
  listId,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly listId: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-label text-fg-muted">
      {label}
      <input
        type="text"
        value={value}
        list={listId}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Branch or commit"
        autoComplete="off"
        spellCheck={false}
        className={cn(DIALOG_FIELD, "h-9 font-mono text-label")}
      />
    </label>
  );
}

export function BranchTargetField({
  branches,
  baseRef,
  headRef,
  onChange,
}: {
  readonly branches: ReadonlyArray<GitBranchInfo>;
  /** Null until edited, which follows the project's default and current branches. */
  readonly baseRef: string | null;
  readonly headRef: string | null;
  readonly onChange: (refs: { readonly baseRef?: string; readonly headRef?: string }) => void;
}) {
  const listId = useId();
  const defaults = branchDefaults(branches);

  return (
    <div className="flex gap-3">
      <RefInput
        label="Review"
        value={headRef ?? defaults.headRef}
        listId={listId}
        onChange={(next) => onChange({ headRef: next })}
      />
      <RefInput
        label="Against"
        value={baseRef ?? defaults.baseRef}
        listId={listId}
        onChange={(next) => onChange({ baseRef: next })}
      />
      <datalist id={listId}>
        {branches.map((branch) => (
          <option key={branch.name} value={branch.name} />
        ))}
      </datalist>
    </div>
  );
}
