import { useNavigate } from "@tanstack/react-router";
import { use, useState } from "react";
import { mapWorkerParents } from "@/components/agents/crewModel.ts";
import { issueSearchParam } from "@/components/issues/issueSheetModel.ts";
import { ReviewTabStrip } from "@/components/reviews/ReviewTabStrip.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadDestination } from "@/lib/workspaceScope.ts";
import { type InboxEntry, type InboxLane, splitInbox, threadOf } from "./inboxModel.ts";
import { InboxList } from "./InboxList.tsx";
import { InboxSourcesContext } from "./inboxSources.ts";
import { RulesPill } from "./RulesPill.tsx";
import { useInbox } from "./useInbox.ts";
import { useInboxVerdicts } from "./useInboxVerdicts.ts";

const LANES = [
  { id: "priority", label: "Priority" },
  { id: "other", label: "Other" },
] as const;

const PANEL_ID = "needs-you-list";

const EMPTY_LANE: Record<InboxLane, string> = {
  priority: "Nothing needs you",
  other: "Nothing else",
};

/** Every decision that waits on the reader, under the composer. An empty inbox leaves no trace. */
export function NeedsYouInbox({ onEmptied }: { readonly onEmptied: () => void }) {
  const navigate = useNavigate();
  const agents = useWorkspaceSelector((s) => s.agents);
  const issues = useWorkspaceSelector((s) => s.issues);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const { handledByRules } = use(InboxSourcesContext);
  const items = useInbox();
  const verdicts = useInboxVerdicts();
  const [lane, setLane] = useState<InboxLane>("priority");
  const lanes = splitInbox(items.filter((item) => !verdicts.isSettled(item)));
  const entries = lanes[lane];
  const quiet = lanes.priority.length === 0 && lanes.other.length === 0;
  const { notice } = verdicts;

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
      void navigate({ to: "/pulls", search: { pr: item.entry.key } });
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

  if (quiet && notice === null && handledByRules === null) return null;

  return (
    <section aria-label="Needs you" className="mt-8">
      <div className="mb-1.5 flex h-7 items-center gap-2 px-0.5">
        {!quiet && (
          <ReviewTabStrip
            label="Needs you"
            tabs={LANES}
            value={lane}
            onChange={setLane}
            panelId={PANEL_ID}
          />
        )}
        <div className="flex-1" />
        <div role="status" className="flex items-center">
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
      </div>
      <div id={PANEL_ID} role="tabpanel">
        {entries.length === 0
          ? !quiet && <p className="px-3 py-2.5 text-label text-fg-muted">{EMPTY_LANE[lane]}</p>
          : null}
        <InboxList
          key={lane}
          entries={entries}
          agents={agents}
          parents={mapWorkerParents(agents, links, agentWork)}
          verdicts={verdicts}
          onOpen={open}
          onEmptied={onEmptied}
        />
      </div>
    </section>
  );
}
