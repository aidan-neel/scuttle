import type { AgentIssue } from "@scuttle/contracts";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import type { OpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";

interface IssueDeleteDialogProps {
  readonly issue: AgentIssue;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDeleted: () => void;
  readonly returnFocus?: OpenerReturnFocus;
}

export function IssueDeleteDialog({
  issue,
  open,
  onOpenChange,
  onDeleted,
  returnFocus,
}: IssueDeleteDialogProps) {
  const { deleteIssue } = useWorkspaceActions();

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${issue.key}?`}
      description={
        <span className="line-clamp-4 break-words">
          This removes “{issue.title}” and its activity history from Scuttle.
        </span>
      }
      confirmLabel="Delete issue"
      onConfirm={async () => {
        await deleteIssue(issue.agentId, issue.id);
        onDeleted();
      }}
      {...(returnFocus ? { returnFocus } : {})}
    />
  );
}
