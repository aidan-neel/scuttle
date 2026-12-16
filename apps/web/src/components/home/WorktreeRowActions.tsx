import { useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { Refresh as RefreshIcon, Trash as TrashIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { WorktreeInfo } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { worktreeLabel } from "@/lib/worktreeLabel.ts";
import { worktreeRemovability } from "./locationSwitcherModel.ts";

/** The removed row takes focus with it, so focus moves to the popover's filter field. */
const refocusFilter = (popup: Element | null) =>
  popup?.querySelector<HTMLElement>("[data-location-filter]")?.focus();

const worktreeRef = (entry: WorktreeInfo) => entry.branch ?? entry.head?.slice(0, 8) ?? "detached";

export function RecreateWorktreeAction({
  disabled,
  onRecreate,
}: {
  readonly disabled: boolean;
  readonly onRecreate: () => void;
}) {
  return (
    <Button
      type="button"
      tabIndex={0}
      variant="ghost"
      size="sm"
      disabled={disabled}
      aria-label="Recreate worktree"
      onClick={onRecreate}
    >
      <Icon icon={RefreshIcon} />
    </Button>
  );
}

export function RemoveWorktreeAction({
  entry,
  projectId,
  currentPath,
  onRemoved,
  onError,
}: {
  readonly entry: WorktreeInfo;
  readonly projectId: string;
  readonly currentPath: string | null;
  readonly onRemoved: () => void;
  readonly onError: (message: string | null) => void;
}) {
  const workspace = useWorkspaceTarget();
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const popupRef = useRef<Element | null>(null);
  const state = worktreeRemovability(entry, currentPath);
  const label = worktreeLabel(entry.path);
  if (state.kind === "blocked") return null;

  const remove = async (force: boolean) => {
    onError(null);
    setRemoving(true);
    try {
      const api = await getPlatformApi(workspace);
      await api.removeProjectWorktree(
        projectId,
        force ? { path: entry.path, force } : { path: entry.path },
      );
      refocusFilter(popupRef.current);
      onRemoved();
    } catch (cause) {
      onError(describeApiError(cause, "Could not remove worktree."));
    } finally {
      setRemoving(false);
      setConfirming(false);
    }
  };

  if (state.kind === "needs-force") {
    return (
      <>
        <Button
          type="button"
          tabIndex={0}
          variant="ghost"
          size="sm"
          aria-label={`Discard changes and remove worktree ${label}`}
          onClick={(event) => {
            popupRef.current = event.currentTarget.closest("[data-location-popup]");
            setDiscardOpen(true);
          }}
        >
          <Icon icon={TrashIcon} />
        </Button>
        <ConfirmDialog
          open={discardOpen}
          onOpenChange={setDiscardOpen}
          title="Discard changes and remove worktree?"
          description={
            <>
              <span className="font-mono text-fg">{worktreeRef(entry)}</span> has uncommitted
              changes. Removing the worktree deletes them permanently.
            </>
          }
          confirmLabel="Discard & remove"
          onConfirm={() => remove(true)}
        >
          <p className="break-all font-mono text-meta text-fg-faint">{entry.path}</p>
        </ConfirmDialog>
      </>
    );
  }

  return (
    <Button
      type="button"
      tabIndex={0}
      variant={confirming ? "destructive" : "ghost"}
      size="sm"
      disabled={removing}
      aria-label={confirming ? `Confirm removing worktree ${label}` : `Remove worktree ${label}`}
      onBlur={() => setConfirming(false)}
      onClick={(event) => {
        popupRef.current = event.currentTarget.closest("[data-location-popup]");
        if (confirming) void remove(false);
        else setConfirming(true);
      }}
    >
      {removing ? (
        <DotSpinner variant="working" label="Removing" className="size-3" />
      ) : (
        <Icon icon={TrashIcon} />
      )}
      {confirming && "Remove"}
    </Button>
  );
}
