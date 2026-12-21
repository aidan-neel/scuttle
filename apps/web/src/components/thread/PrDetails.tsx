import { ExternalLink } from "@mynaui/icons-react";
import { RailCard } from "./crew/RailCard.tsx";
import type { AgentIssue, PrSnapshot } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { parsePrUrl, prNumberLabel, type PrRef } from "./entityLinks.ts";
import { SubagentInlineLink } from "./SubagentInlineLink.tsx";

function Detail({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_1fr] items-baseline gap-3 py-2">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function PrDetails({
  pr,
  snapshot,
  failed,
  state,
  renderIssue,
  className,
}: {
  readonly pr: PrRef;
  readonly snapshot: PrSnapshot | null;
  readonly failed: boolean;
  readonly state: ReactNode;
  readonly renderIssue: (issue: AgentIssue) => ReactNode;
  readonly className: string;
}) {
  const url = pr.canonicalUrl.toLowerCase();
  const matches = (item: { readonly prUrl?: string }) =>
    item.prUrl !== undefined && parsePrUrl(item.prUrl)?.canonicalUrl.toLowerCase() === url;
  const worker = useWorkspaceSelector(
    (s) =>
      Object.values(s.threadDelegations).flat().find(matches) ??
      Object.values(s.agentWork)
        .flatMap((work) => work.delegations)
        .find(matches),
  );
  const issue = useWorkspaceSelector(
    (s) => s.issues.find(matches) ?? s.issues.find((i) => i.id === worker?.issueId),
  );
  const threadId = worker?.childThreadId ?? issue?.assignedThreadId;
  const forge = pr.forge === "github" ? "GitHub" : "GitLab";
  return (
    <RailCard
      label="Pull request"
      closeLabel="Close pull request"
      className={className}
      title={<span className="block truncate">{pr.repo}</span>}
      summary={
        <span className="mr-auto text-label tabular-nums text-fg-muted">{prNumberLabel(pr)}</span>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
        <h3 className="text-body leading-snug font-semibold wrap-anywhere text-fg">
          {snapshot?.title ?? (failed ? "Couldn't load pull request" : "Loading pull request…")}
        </h3>
        <div className="mt-3 flex items-center gap-2 text-label text-fg-muted">
          {state}
          {snapshot?.author && <span>by {snapshot.author}</span>}
        </div>
        <dl className="my-3 border-y border-line py-2 text-label text-fg">
          {snapshot && (
            <>
              <Detail label="Branches">
                <span className="tabular-nums">
                  {snapshot.headBranch} → {snapshot.baseBranch}
                </span>
              </Detail>
              <Detail label="Checks">
                {snapshot.passedChecks + snapshot.failedChecks + snapshot.pendingChecks === 0 ? (
                  "No checks reported"
                ) : (
                  <span className="flex flex-wrap gap-x-3 tabular-nums">
                    <span className="text-success">{snapshot.passedChecks} passed</span>
                    <span className={snapshot.failedChecks ? "text-danger" : undefined}>
                      {snapshot.failedChecks} failed
                    </span>
                    <span className={snapshot.pendingChecks ? "text-warning" : undefined}>
                      {snapshot.pendingChecks} pending
                    </span>
                  </span>
                )}
              </Detail>
              {snapshot.reviewDecision && (
                <Detail label="Review">
                  <span className="first-letter:uppercase inline-block">
                    {snapshot.reviewDecision.toLowerCase().replaceAll("_", " ")}
                  </span>
                </Detail>
              )}
            </>
          )}
          {issue && (
            <Detail label="Issue">
              {renderIssue(issue)} {issue.title}
            </Detail>
          )}
          {threadId && (
            <Detail label="Thread">
              <SubagentInlineLink threadId={threadId} label={worker?.title} />
            </Detail>
          )}
        </dl>
        <Button variant="secondary" size="md" onClick={() => openExternalUrl(pr.url)}>
          <Icon icon={ExternalLink} />
          Open on {forge}
        </Button>
      </div>
    </RailCard>
  );
}
