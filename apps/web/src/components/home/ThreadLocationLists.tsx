import {
  DangerTriangle as DangerIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
} from "@mynaui/icons-react";
import type { ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { useState } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import type { SwitcherView } from "./LocationSwitcher.tsx";
import {
  branchHolders,
  capRows,
  filterBranches,
  filterWorktrees,
  linkedWorktrees,
  type Loadable,
  typedWorktreeBranch,
} from "./locationSwitcherModel.ts";
import {
  CreateWorktreeRow,
  EmptyRows,
  LocalBranchRow,
  RowSection,
  SwitcherRow,
  Tag,
  ThreadsTag,
} from "./LocationSwitcherParts.tsx";
import type { ThreadLocationControl } from "./useThreadLocationControls.ts";
import { RecreateWorktreeAction, RemoveWorktreeAction } from "./WorktreeRowActions.tsx";

export function MoreRowsHint({ hidden }: { readonly hidden: number }) {
  if (hidden === 0) return null;
  return <p className="px-2 py-1 text-meta text-fg-faint">{hidden} more — keep typing to filter</p>;
}

export const worktreeMissing = (status: Loadable<ThreadWorktreeStatus>): boolean =>
  status.kind === "ready" && status.value.attached && !status.value.exists;

const ready = <T,>(loadable: Loadable<ReadonlyArray<T>>): ReadonlyArray<T> =>
  loadable.kind === "ready" ? loadable.value : [];

function ErrorLine({ message }: { readonly message: string | null }) {
  if (message === null) return null;
  return (
    <p role="alert" className="px-2 py-1.5 text-label text-danger">
      {message}
    </p>
  );
}

/** The thread's own worktree stays listed while its folder is missing, since git may have pruned it. */
const worktreeEntries = (
  control: ThreadLocationControl,
  worktrees: ReadonlyArray<WorktreeInfo>,
): ReadonlyArray<WorktreeInfo> => {
  const linked = linkedWorktrees(worktrees);
  const { thread } = control;
  const path = thread.runtime === "worktree" ? thread.worktreePath : undefined;
  if (path === undefined || linked.some((entry) => entry.path === path)) return linked;

  return [{ path, branch: thread.branch, head: null, isMain: false, isBare: false }, ...linked];
};

export function ThreadWorktreeList({
  control,
  status,
  worktrees,
  view,
  base,
  createBlockedReason,
  onCreateNamed,
  onRecreate,
  onWorktreesChanged,
}: {
  readonly control: ThreadLocationControl;
  readonly status: Loadable<ThreadWorktreeStatus>;
  readonly worktrees: Loadable<ReadonlyArray<WorktreeInfo>>;
  readonly view: SwitcherView;
  readonly base: string;
  readonly createBlockedReason: string | null;
  readonly onCreateNamed: (name: string) => void;
  readonly onRecreate: () => void;
  readonly onWorktreesChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const { thread, busy, running } = control;
  const all = ready(worktrees);
  const currentPath = thread.runtime === "worktree" ? (thread.worktreePath ?? null) : null;
  const entryMatches = capRows(
    filterWorktrees(worktreeEntries(control, all), view.query).toSorted(
      (a, b) => Number(b.path === currentPath) - Number(a.path === currentPath),
    ),
  );
  const entries = entryMatches.rows;
  const branchMatches = capRows(filterBranches(control.branches, view.query));
  const branches = branchMatches.rows;
  const typed = typedWorktreeBranch(view.query, control.branches, all);
  const restorable = status.kind === "ready" && status.value.restorable;

  const worktreeRow = (entry: WorktreeInfo) => {
    const current = entry.path === currentPath;
    const missing = current && worktreeMissing(status);
    const dirtyCount = current && status.kind === "ready" ? status.value.changedFileCount : 0;
    const users = entry.usedBy ?? [];
    const select = () => {
      if (missing) {
        if (restorable) onRecreate();
        return;
      }
      if (current) {
        view.close();
        return;
      }
      view.close();
      void control.onAttachWorktree(entry);
    };

    let trailing = null;
    if (missing) trailing = <Tag tone="warning">Missing</Tag>;
    else if (dirtyCount > 0) trailing = <Tag tone="warning">{`${dirtyCount} uncommitted`}</Tag>;
    else if (entry.isDirty === true) trailing = <Tag tone="warning">Uncommitted</Tag>;
    else if (users.length > 0 && !current) trailing = <ThreadsTag titles={users} />;

    return (
      <SwitcherRow
        key={entry.path}
        icon={missing ? DangerIcon : FolderIcon}
        tone={missing ? "warning" : "default"}
        title={worktreeLabel(entry.path)}
        subtitle={entry.branch ?? entry.head?.slice(0, 8) ?? "detached"}
        trailing={trailing}
        checked={current && !missing}
        disabled={busy || (running && !current) || (missing && !restorable)}
        onSelect={select}
        actions={
          missing ? (
            restorable && <RecreateWorktreeAction disabled={busy} onRecreate={onRecreate} />
          ) : (
            <RemoveWorktreeAction
              entry={entry}
              projectId={thread.projectId}
              currentPath={currentPath}
              onRemoved={onWorktreesChanged}
              onError={setError}
            />
          )
        }
      />
    );
  };

  const loading = worktrees.kind === "loading" || worktrees.kind === "idle";
  const empty = entries.length === 0 && branches.length === 0 && typed === null;
  return (
    <>
      <ErrorLine message={worktrees.kind === "error" ? worktrees.message : error} />
      {entries.length > 0 && (
        <RowSection title="Worktrees">
          {entries.map(worktreeRow)}
          <MoreRowsHint hidden={entryMatches.hidden} />
        </RowSection>
      )}
      {loading && entries.length === 0 && (
        <div className="flex items-center gap-2 px-2 pt-2 text-meta text-fg-faint">
          <DotSpinner variant="working" label="Loading worktrees" className="size-3" />
          Loading worktrees…
        </div>
      )}
      {branches.length > 0 && (
        <RowSection title="Start a worktree from">
          {branches.map((branch) => (
            <SwitcherRow
              key={branch.name}
              icon={GitBranchIcon}
              title={branch.name}
              mono
              hint="New worktree ↵"
              disabled={createBlockedReason !== null}
              onSelect={() => view.openForm({ base: branch.name })}
            />
          ))}
          <MoreRowsHint hidden={branchMatches.hidden} />
        </RowSection>
      )}
      {typed !== null && (
        <CreateWorktreeRow
          name={typed}
          base={base}
          disabled={createBlockedReason !== null}
          onSelect={() => onCreateNamed(typed)}
        />
      )}
      {empty && !loading && (
        <EmptyRows>No worktrees or branches match “{view.query.trim()}”</EmptyRows>
      )}
    </>
  );
}

function LocalStatus({
  branch,
  status,
}: {
  readonly branch: string;
  readonly status: Loadable<ThreadWorktreeStatus>;
}) {
  const count = status.kind === "ready" ? status.value.changedFileCount : 0;
  return (
    <div className="mt-1 flex min-h-8 items-center gap-2 rounded-row bg-(--wash) px-2">
      <Icon icon={MonitorIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="min-w-0 flex-1 truncate text-label">
        Local checkout <span className="font-mono text-meta text-fg-muted">{branch}</span>
      </span>
      {status.kind === "loading" ? (
        <DotSpinner variant="working" label="Checking changes" className="size-3 text-fg-faint" />
      ) : count > 0 ? (
        <Tag tone="warning">{`${count} uncommitted`}</Tag>
      ) : (
        status.kind === "ready" && (
          <span className="flex shrink-0 items-center gap-1.5 text-meta text-fg-faint">
            <span aria-hidden className="size-1.5 rounded-full bg-success" />
            Clean
          </span>
        )
      )}
    </div>
  );
}

export function ThreadLocalList({
  control,
  status,
  worktrees,
  view,
}: {
  readonly control: ThreadLocationControl;
  readonly status: Loadable<ThreadWorktreeStatus>;
  readonly worktrees: Loadable<ReadonlyArray<WorktreeInfo>>;
  readonly view: SwitcherView;
}) {
  const { thread, busy, running } = control;
  const localBranch = control.branches.find((branch) => branch.isCurrent)?.name;
  if (thread.runtime === "worktree") {
    return (
      <RowSection title="Local checkout">
        <SwitcherRow
          icon={MonitorIcon}
          title="Move this thread to the local checkout"
          subtitle={localBranch}
          hint={running ? "After this turn" : undefined}
          disabled={busy}
          onSelect={() => {
            view.close();
            void control.onSwitchToLocal();
          }}
        />
      </RowSection>
    );
  }

  const holders = branchHolders(ready(worktrees));
  const matches = filterBranches(control.branches, view.query);
  const { rows: branches, hidden } = capRows(matches);
  return (
    <>
      <LocalStatus branch={thread.branch} status={status} />
      <RowSection title="Branches">
        {branches.map((branch) => {
          const holder = holders.get(branch.name);
          return (
            <LocalBranchRow
              key={branch.name}
              name={branch.name}
              holder={holder === undefined ? null : worktreeLabel(holder.path)}
              badge={branch.isDefault ? "default" : null}
              checked={branch.name === thread.branch}
              disabled={busy}
              onSelect={() => {
                control.onBranchChange(branch.name);
                view.close();
              }}
            />
          );
        })}
        <MoreRowsHint hidden={hidden} />
        {branches.length === 0 && <EmptyRows>No branches match “{view.query.trim()}”</EmptyRows>}
      </RowSection>
    </>
  );
}
