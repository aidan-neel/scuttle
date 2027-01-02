import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, use } from "react";
import { mapWorkerParents } from "@/components/agents/crewModel.ts";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { DecisionDialog } from "@/components/inbox/DecisionDialog.tsx";
import type { InboxEntry } from "@/components/inbox/inboxModel.ts";
import { threadOf } from "@/components/inbox/inboxModel.ts";
import { InboxSourcesContext } from "@/components/inbox/inboxSources.ts";
import { useNeedsYouJump } from "@/components/inbox/needsYouJump.ts";
import { RulesPill } from "@/components/inbox/RulesPill.tsx";
import { useDecisionQueue } from "@/components/inbox/useDecisionQueue.ts";
import { useInbox } from "@/components/inbox/useInbox.ts";
import { useInboxVerdicts } from "@/components/inbox/useInboxVerdicts.ts";
import { issueSearchParam } from "@/components/issues/issueSheetModel.ts";
import { Button } from "@/components/ui/Button.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadDestination } from "@/lib/workspaceScope.ts";
import { boardDecisions } from "./workDecisions.ts";

/** Every decision on the board, the dialog that settles them, and what the header says about them. */
export function useWorkDecisions(): {
  readonly decisions: ReadonlyArray<InboxEntry>;
  readonly review: (id: string) => void;
  readonly status: ReactNode;
  readonly dialog: ReactNode;
} {
  const navigate = useNavigate();
  const agents = useWorkspaceSelector((s) => s.agents);
  const issues = useWorkspaceSelector((s) => s.issues);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const { handledByRules } = use(InboxSourcesContext);
  const items = useInbox();
  const verdicts = useInboxVerdicts();
  const decisions = boardDecisions(items.filter((item) => !verdicts.isSettled(item)));
  const queue = useDecisionQueue(decisions);
  const { notice } = verdicts;

  useNeedsYouJump(queue.openNext);

  const open = ({ item }: InboxEntry) => {
    if (item.kind === "issue") {
      void navigate({ to: "/issues", search: { issue: issueSearchParam(item.issue, issues) } });
      return;
    }
    if (item.kind === "review") {
      void navigate({ to: "/reviews", search: { review: item.review.id } });
      return;
    }
    if (item.kind === "pull") {
      openExternalUrl(item.entry.pull.url);
      return;
    }
    const thread = threadOf(item);
    if (thread === null) return;
    const owner = agents.find((agent) => agent.primaryThreadId === thread.id);
    void navigate(
      owner === undefined
        ? threadDestination(thread)
        : { to: "/bots/$agentId", params: { agentId: owner.id } },
    );
  };

  return {
    decisions,
    review: queue.open,
    status: (
      <>
        <div role="status" className="desktop-no-drag flex items-center">
          {notice !== null && (
            <>
              <span className="text-label text-fg-muted">{notice.label}</span>
              <Button variant="quiet" size="md" onClick={verdicts.undo}>
                Undo
              </Button>
            </>
          )}
        </div>
        {notice === null && handledByRules !== null && <RulesPill handled={handledByRules} />}
      </>
    ),
    dialog: (
      <DecisionDialog
        queue={queue}
        total={decisions.length}
        agents={agents}
        parents={mapWorkerParents(agents, links, agentWork)}
        verdicts={verdicts}
        onOpen={open}
      />
    ),
  };
}
