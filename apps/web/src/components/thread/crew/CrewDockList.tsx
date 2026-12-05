import { CrewApprovalList } from "../CrewApprovalsPanel.tsx";
import { CrewWorkerRow } from "./CrewWorkerRow.tsx";
import type { Crew } from "./useCrew.ts";

interface CrewDockListProps {
  readonly crew: Crew;
  readonly expanded: boolean;
  readonly returnFocusId: string;
  readonly onOpenWorker: (childThreadId: string) => void;
}

export function CrewDockList({ crew, expanded, returnFocusId, onOpenWorker }: CrewDockListProps) {
  const workersShown = expanded && crew.members.length > 0;
  if (!workersShown && crew.otherAsks.length === 0) return null;

  return (
    <div data-approval-scope={returnFocusId}>
      {workersShown && (
        <ul
          aria-label="Workers"
          className="flex max-h-[min(26rem,45vh)] flex-col overflow-y-auto px-1 pb-1"
        >
          {crew.members.map((member) => (
            <CrewWorkerRow
              key={member.delegationId}
              member={member}
              returnFocusId={returnFocusId}
              onRespond={(approvalId, input) => crew.respond(member, approvalId, input)}
            />
          ))}
        </ul>
      )}
      {crew.otherAsks.length > 0 && (
        <div className="px-2 pb-2">
          <CrewApprovalList
            approvals={crew.otherAsks}
            returnFocusId={returnFocusId}
            onRespond={crew.respondOther}
            onOpenWorker={onOpenWorker}
          />
        </div>
      )}
    </div>
  );
}
