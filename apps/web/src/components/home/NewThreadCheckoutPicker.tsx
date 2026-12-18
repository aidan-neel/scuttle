import {
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
} from "@mynaui/icons-react";
import { resourceValue } from "@scuttle/client-runtime";
import type { GitBranchInfo, WorktreeInfo } from "@scuttle/contracts";
import { useState } from "react";
import { useDeferredReady } from "@/components/ui/useDeferredReady.ts";
import { useResource } from "@/lib/resourceCache.ts";
import { useWorktreeResources, SETTINGS_KEY } from "@/lib/worktreeResources.ts";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import { LocationPill } from "./LocationPill.tsx";
import { LocationSwitcher, type SwitcherView } from "./LocationSwitcher.tsx";
import {
  branchHolders,
  capRows,
  filterBranches,
  filterWorktrees,
  typedWorktreeBranch,
  worktreePathPreview,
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
import type { NewThreadCheckoutState } from "./NewThreadCheckout.tsx";
import { MoreRowsHint } from "./ThreadLocationLists.tsx";
import { NewWorktreeForm } from "./NewWorktreeForm.tsx";
import { RemoveWorktreeAction } from "./WorktreeRowActions.tsx";

const worktreeName = (entry: WorktreeInfo) => entry.branch ?? worktreeLabel(entry.path);

export const checkoutSummary = (
  checkout: Pick<NewThreadCheckoutState, "choice" | "worktree">,
  branch: string,
): { readonly prefix?: string; readonly label: string; readonly description: string } => {
  const { choice, worktree } = checkout;
  if (choice.kind === "local") return { label: branch, description: `Local checkout ${branch}` };
  if (choice.kind === "existing-worktree" && worktree !== null) {
    const name = worktreeName(worktree);
    return { label: name, description: `Existing worktree ${name}` };
  }
  if (choice.kind === "new-worktree" && choice.name !== null) {
    return {
      prefix: "New",
      label: choice.name,
      description: `New worktree ${choice.name} from ${branch}`,
    };
  }

  return {
    prefix: "New worktree from",
    label: branch,
    description: `New worktree from ${branch}`,
  };
};

interface ListProps {
  readonly checkout: NewThreadCheckoutState;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly branch: string;
  readonly onBranchChange: (branch: string) => void;
  readonly projectId: string | null;
  readonly view: SwitcherView;
}

function WorktreeChoices({
  checkout,
  branches,
  branch,
  onBranchChange,
  projectId,
  view,
}: ListProps) {
  const [error, setError] = useState<string | null>(null);
  const { choice } = checkout;
  const entryMatches = capRows(filterWorktrees(checkout.worktrees, view.query));
  const baseMatches = capRows(filterBranches(branches, view.query));
  const entries = entryMatches.rows;
  const bases = baseMatches.rows;
  const typed = typedWorktreeBranch(view.query, branches, checkout.worktrees);
  const startNew = (base: string, name: string | null) => {
    onBranchChange(base);
    checkout.choose({ kind: "new-worktree", name, startFromOrigin: null });
    view.close();
  };

  return (
    <>
      {error !== null && (
        <p role="alert" className="px-2 py-1.5 text-label text-danger">
          {error}
        </p>
      )}
      {entries.length > 0 && (
        <RowSection title="Worktrees">
          {entries.map((entry) => {
            const users = entry.usedBy ?? [];
            return (
              <SwitcherRow
                key={entry.path}
                icon={FolderIcon}
                title={worktreeLabel(entry.path)}
                subtitle={entry.branch ?? entry.head?.slice(0, 8) ?? "detached"}
                checked={choice.kind === "existing-worktree" && choice.path === entry.path}
                trailing={
                  entry.isDirty === true ? (
                    <Tag tone="warning">Uncommitted</Tag>
                  ) : (
                    users.length > 0 && <ThreadsTag titles={users} />
                  )
                }
                onSelect={() => {
                  checkout.choose({ kind: "existing-worktree", path: entry.path });
                  view.close();
                }}
                actions={
                  projectId !== null && (
                    <RemoveWorktreeAction
                      entry={entry}
                      projectId={projectId}
                      currentPath={null}
                      onRemoved={checkout.reloadWorktrees}
                      onError={setError}
                    />
                  )
                }
              />
            );
          })}
          <MoreRowsHint hidden={entryMatches.hidden} />
        </RowSection>
      )}
      {bases.length > 0 && (
        <RowSection title="Start a worktree from">
          {bases.map((base) => (
            <SwitcherRow
              key={base.name}
              icon={GitBranchIcon}
              title={base.name}
              mono
              hint="New worktree ↵"
              checked={
                choice.kind === "new-worktree" && choice.name === null && base.name === branch
              }
              onSelect={() => startNew(base.name, null)}
            />
          ))}
          <MoreRowsHint hidden={baseMatches.hidden} />
        </RowSection>
      )}
      {typed !== null && (
        <CreateWorktreeRow
          name={typed}
          base={branch}
          disabled={false}
          onSelect={() => startNew(branch, typed)}
        />
      )}
      {entries.length === 0 && bases.length === 0 && typed === null && (
        <EmptyRows>
          {checkout.loadingWorktrees
            ? "Loading worktrees…"
            : `No worktrees or branches match “${view.query.trim()}”`}
        </EmptyRows>
      )}
    </>
  );
}

function LocalChoices({ checkout, branches, branch, onBranchChange, view }: ListProps) {
  const { rows: matches, hidden } = capRows(filterBranches(branches, view.query));
  if (matches.length === 0) return <EmptyRows>No branches match “{view.query.trim()}”</EmptyRows>;

  const holders = branchHolders(checkout.worktrees);
  return (
    <RowSection title="Branches">
      {matches.map((option) => {
        const holder = holders.get(option.name);
        return (
          <LocalBranchRow
            key={option.name}
            name={option.name}
            holder={holder === undefined ? null : worktreeLabel(holder.path)}
            badge={option.isCurrent ? "current" : null}
            checked={checkout.choice.kind === "local" && option.name === branch}
            disabled={false}
            onSelect={() => {
              onBranchChange(option.name);
              checkout.choose({ kind: "local" });
              view.close();
            }}
          />
        );
      })}
      <MoreRowsHint hidden={hidden} />
    </RowSection>
  );
}

export function NewThreadCheckoutPicker({
  checkout,
  branches,
  branch,
  onBranchChange,
  projectId = null,
  projectPath = null,
  onWarmBranches,
}: {
  readonly checkout: NewThreadCheckoutState;
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly branch: string;
  readonly onBranchChange: (branch: string) => void;
  readonly projectId?: string | null;
  readonly projectPath?: string | null;
  readonly onWarmBranches?: () => void;
}) {
  const { warmWorktreeData, worktreeSettingsCache } = useWorktreeResources();
  const ready = useDeferredReady();
  const [warmRequested, setWarmRequested] = useState(false);
  const settingsState = useResource(worktreeSettingsCache, SETTINGS_KEY, {
    enabled: ready || warmRequested,
    staleMs: 30_000,
  });
  const settings = resourceValue(settingsState) ?? null;
  const summary = checkoutSummary(checkout, branch);
  const local = checkout.choice.kind === "local";
  const listProps = { checkout, branches, branch, onBranchChange, projectId };

  return (
    <LocationSwitcher
      label="Checkout and branch"
      triggerLabel={`Checkout: ${summary.description}`}
      trigger={
        <LocationPill
          icon={local ? MonitorIcon : FolderIcon}
          label={summary.label}
          {...(summary.prefix === undefined ? {} : { prefix: summary.prefix })}
        />
      }
      currentTab={local ? "local" : "worktree"}
      worktreeCount={checkout.loadingWorktrees ? null : checkout.worktrees.length}
      createBlockedReason={null}
      onOpen={() => {
        setWarmRequested(true);
        checkout.refreshWorktrees();
        worktreeSettingsCache.refresh(SETTINGS_KEY);
      }}
      onWarm={() => {
        setWarmRequested(true);
        warmWorktreeData(projectId, null);
        onWarmBranches?.();
      }}
      renderList={(view) =>
        view.tab === "local" ? (
          <LocalChoices {...listProps} view={view} />
        ) : (
          <WorktreeChoices {...listProps} view={view} />
        )
      }
      renderForm={(seed, actions) => (
        <NewWorktreeForm
          seed={seed}
          branches={branches}
          defaultBase={branch}
          defaultStartFromOrigin={settings?.startFromOrigin ?? true}
          uncommittedCount={0}
          namePlaceholder="Named after the thread"
          pathPreview={(name) =>
            settings === null || projectPath === null
              ? null
              : worktreePathPreview({ root: settings.worktreeRoot, projectPath, name })
          }
          submitLabel="Create worktree"
          busy={false}
          onCancel={actions.cancel}
          onSubmit={(request) => {
            onBranchChange(request.base);
            checkout.choose({
              kind: "new-worktree",
              name: request.name === "" ? null : request.name,
              startFromOrigin: request.startFromOrigin,
            });
            actions.close();
          }}
        />
      )}
    />
  );
}
