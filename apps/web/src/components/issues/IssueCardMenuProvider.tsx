import { X as XIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
import { createContext, type ReactNode, use, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DialogAlert } from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { IssueDeleteDialog } from "./IssueDeleteDialog.tsx";
import { useRunIssue } from "./useRunIssue.ts";

interface IssueCardMenuActions {
  readonly startingIds: ReadonlySet<AgentIssue["id"]>;
  readonly patch: (issue: AgentIssue, input: UpdateIssueInput) => void;
  readonly run: (issue: AgentIssue, runner: Agent) => void;
  readonly copy: (text: string) => void;
  readonly requestDelete: (issue: AgentIssue, opener: HTMLElement | null) => void;
}

const IssueCardMenuContext = createContext<IssueCardMenuActions | null>(null);

export function useIssueCardMenuActions(): IssueCardMenuActions {
  const actions = use(IssueCardMenuContext);
  if (actions === null) {
    throw new Error("Wrap the issue board in IssueCardMenuProvider to use card menus.");
  }

  return actions;
}

// Card menus unmount when their issue changes column or is deleted, so the delete dialog and any
// failure from a menu action live up here.
export function IssueCardMenuProvider({
  onDeleted,
  children,
}: {
  readonly onDeleted: (issue: AgentIssue) => void;
  readonly children: ReactNode;
}) {
  const { updateIssue } = useWorkspaceActions();
  const runIssue = useRunIssue();
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();
  const [startingIds, setStartingIds] = useState<ReadonlySet<AgentIssue["id"]>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [deletion, setDeletion] = useState<{
    readonly issue: AgentIssue;
    readonly open: boolean;
  } | null>(null);

  const attempt = (action: Promise<unknown>, fallback: string) => {
    setError(null);

    return action.catch((cause: unknown) => setError(describeApiError(cause, fallback)));
  };

  const actions: IssueCardMenuActions = {
    startingIds,
    patch: (issue, input) => {
      const saved = updateIssue(issue.agentId, issue.id, { ...input, actor: "user" });
      void attempt(saved, `The change to ${issue.key} was not saved.`);
    },
    run: (issue, runner) => {
      if (startingIds.has(issue.id)) return;

      setStartingIds((ids) => new Set(ids).add(issue.id));
      const started = attempt(
        runIssue(issue, runner),
        `${runner.name} could not start this issue.`,
      );
      void started.finally(() =>
        setStartingIds((ids) => new Set([...ids].filter((id) => id !== issue.id))),
      );
    },
    copy: (text) => {
      const written =
        navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("No clipboard"));
      void attempt(written, "Nothing was copied. Allow clipboard access and try again.");
    },
    requestDelete: (issue, opener) => {
      rememberOpener(opener);
      setDeletion({ issue, open: true });
    },
  };

  return (
    <IssueCardMenuContext value={actions}>
      {children}
      {error !== null && (
        <div className="absolute bottom-3 left-1/2 z-10 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-card bg-menu py-1.5 pr-1.5 pl-3 shadow-menu">
          <DialogAlert message={error} wrap />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
          >
            <Icon icon={XIcon} />
          </Button>
        </div>
      )}
      {deletion !== null && (
        <IssueDeleteDialog
          issue={deletion.issue}
          open={deletion.open}
          onOpenChange={(open) => setDeletion({ issue: deletion.issue, open })}
          onDeleted={() => onDeleted(deletion.issue)}
          returnFocus={returnFocus}
        />
      )}
    </IssueCardMenuContext>
  );
}
