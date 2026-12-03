import { QuestionCircle as QuestionCircleIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { CrewApproval } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { useCrewApprovals } from "./useCrewApprovals.ts";

const isDeclineOption = (optionId: string) =>
  optionId === "decline" || optionId.startsWith("reject");

function CrewApprovalRow({
  item,
  onResolved,
}: {
  readonly item: CrewApproval;
  readonly onResolved: (approvalId: string) => void;
}) {
  const navigate = useNavigate();
  const { respondApproval } = useWorkspaceActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { approval } = item;
  const worker = item.key ? `${item.key} · ${item.title}` : item.title;

  const openWorker = () =>
    void navigate({ to: "/threads/$threadId", params: { threadId: item.childThreadId } });

  const pick = (optionId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    respondApproval(item.childThreadId, approval.id, { optionId }).then(
      () => onResolved(approval.id),
      (cause: unknown) => {
        setBusy(false);
        setError(describeApiError(cause, "Could not send your answer."));
      },
    );
  };

  return (
    <li className="flex flex-col gap-2 border-t border-line pt-2.5 first:border-t-0 first:pt-0">
      <button
        type="button"
        onClick={openWorker}
        className="w-fit max-w-full cursor-pointer truncate rounded-chip text-left text-meta font-medium text-fg-secondary outline-none hover:text-fg focus-visible:shadow-focus"
      >
        {worker}
      </button>
      <div className="text-body font-medium text-fg">{approval.title}</div>
      {approval.command && (
        <pre className="overflow-x-auto rounded-control bg-chrome px-3 py-2 font-mono text-[0.8125rem] text-fg-secondary">
          {approval.command}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {isQuestionApproval(approval) ? (
          <Button variant="primary" size="sm" onClick={openWorker}>
            Answer in thread
          </Button>
        ) : (
          approval.options.map((option, index) => (
            <Button
              key={option.id}
              variant={
                isDeclineOption(option.id) ? "destructive" : index === 0 ? "primary" : "secondary"
              }
              size="sm"
              disabled={busy}
              onClick={() => pick(option.id)}
            >
              {option.label}
            </Button>
          ))
        )}
      </div>
      {error && <p className="text-label text-danger">{error}</p>}
    </li>
  );
}

/** Approvals the workers under this thread are waiting on, so the parent can answer in place. */
export function CrewApprovalsPanel({ threadId }: { readonly threadId: string }) {
  const { approvals, resolve } = useCrewApprovals(threadId);
  if (approvals.length === 0) return null;

  return (
    <section
      aria-label="Subagents waiting on you"
      className="rounded-card bg-panel p-3 shadow-raised"
    >
      <div className="mb-2.5 flex items-center gap-2">
        <Icon icon={QuestionCircleIcon} className="size-[1.0625rem] shrink-0 text-input" />
        <span className="text-label font-medium text-fg">
          {approvals.length === 1
            ? "A subagent needs your approval"
            : `${approvals.length} subagents need your approval`}
        </span>
      </div>
      <ul className="flex flex-col gap-2.5">
        {approvals.map((item) => (
          <CrewApprovalRow key={item.approval.id} item={item} onResolved={resolve} />
        ))}
      </ul>
    </section>
  );
}
