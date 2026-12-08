import { GitBranch as GitBranchIcon } from "@mynaui/icons-react";
import type { GitBranchInfo } from "@scuttle/contracts";
import { useId, useState } from "react";
import { GitInput } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import type { FormSeed } from "./LocationSwitcher.tsx";
import type { NewWorktreeRequest } from "./locationSwitcherModel.ts";

const changeCount = (count: number) =>
  count === 1 ? "1 uncommitted change" : `${count} uncommitted changes`;

function ToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-3">
      <span className="min-w-0 truncate text-label text-fg-secondary">{label}</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} />
    </div>
  );
}

export function NewWorktreeForm({
  seed,
  branches,
  defaultBase,
  defaultStartFromOrigin,
  uncommittedCount,
  namePlaceholder,
  pathPreview,
  submitLabel,
  busy,
  onCancel,
  onSubmit,
}: {
  readonly seed: FormSeed;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly defaultBase: string;
  readonly defaultStartFromOrigin: boolean;
  readonly uncommittedCount: number;
  readonly namePlaceholder: string;
  readonly pathPreview: (name: string) => string | null;
  readonly submitLabel: string;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onSubmit: (request: NewWorktreeRequest) => void;
}) {
  const nameId = useId();
  const [name, setName] = useState(seed.name);
  const [base, setBase] = useState(seed.base ?? defaultBase);
  const [startFromOrigin, setStartFromOrigin] = useState(defaultStartFromOrigin);
  const [bringChanges, setBringChanges] = useState(uncommittedCount > 0 && seed.base === null);
  const path = pathPreview(name);
  const baseOptions = branches.some((branch) => branch.name === base)
    ? branches
    : [{ name: base, isCurrent: false, isDefault: false, isWorktree: false }, ...branches];

  return (
    <form
      aria-label="New worktree"
      className="flex flex-col gap-2 px-1.5 pt-2 pb-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ name: name.trim(), base, startFromOrigin, bringChanges });
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-meta text-fg-muted">
          Branch
        </label>
        <GitInput
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={namePlaceholder}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          autoFocus
        />
        {path !== null && (
          <p
            title={path}
            className="truncate text-left font-mono text-[0.6875rem] text-fg-faint [direction:rtl]"
          >
            <span dir="ltr">{path}</span>
          </p>
        )}
      </div>
      <div className="flex min-h-7 items-center gap-2">
        <span className="text-label text-fg-secondary">From</span>
        <Picker
          label="Base branch"
          variant="field"
          side="top"
          disabled={bringChanges}
          value={base}
          onValueChange={setBase}
          icon={<Icon icon={GitBranchIcon} className="text-fg-muted" />}
          labelClassName="font-mono text-meta"
          className="min-w-0 max-w-[13rem]"
          options={baseOptions.map((branch) => ({ value: branch.name, label: branch.name }))}
        />
        {bringChanges && (
          <span className="min-w-0 truncate text-meta text-fg-faint">your local checkout</span>
        )}
      </div>
      {!bringChanges && (
        <ToggleRow
          label={`Start from origin/${base}`}
          checked={startFromOrigin}
          onCheckedChange={setStartFromOrigin}
        />
      )}
      {uncommittedCount > 0 && (
        <ToggleRow
          label={`Bring ${changeCount(uncommittedCount)}`}
          checked={bringChanges}
          onCheckedChange={setBringChanges}
        />
      )}
      <div className="flex items-center justify-end gap-2 pt-1">
        <Button type="button" tabIndex={0} variant="ghost" size="dialog" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" tabIndex={0} variant="primary" size="dialog" disabled={busy}>
          {busy && <DotSpinner variant="working" label="Creating worktree" className="size-3" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
