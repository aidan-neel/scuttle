import { Dialog } from "@base-ui/react/dialog";
import { ExternalLink, X } from "@mynaui/icons-react";
import type { AgentIssue, PrSnapshot } from "@scuttle/contracts";
import { useMotionValue } from "motion/react";
import type { ReactNode } from "react";
import { openExternalUrl } from "@/components/git/gitApi.ts";
import { useIssueSheetPresence } from "@/components/issues/useIssueSheetMotion.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SheetPanel } from "@/components/ui/SheetPanel.tsx";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { parsePrUrl, prNumberLabel, type PrRef } from "./entityLinks.ts";
import { SubagentInlineLink } from "./SubagentInlineLink.tsx";

function Detail({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_1fr] items-baseline gap-3 py-2">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function PrSheet({
  pr,
  snapshot,
  failed,
  state,
  renderIssue,
  onClose,
}: {
  readonly pr: PrRef;
  readonly snapshot: PrSnapshot | null;
  readonly failed: boolean;
  readonly state: ReactNode;
  readonly renderIssue: (issue: AgentIssue) => ReactNode;
  readonly onClose: () => void;
}) {
  const progress = useMotionValue(0);
  const { panelX, contentOpacity, isPresent } = useIssueSheetPresence(progress);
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
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40" />
        <div className="@container/board pointer-events-none fixed inset-0 z-40">
          <Dialog.Popup
            inert={!isPresent}
            className="absolute inset-0 overflow-clip outline-none @min-[46rem]/board:left-auto @min-[46rem]/board:w-[min(36rem,max(24rem,calc(100cqi_-_21rem)))]"
          >
            <SheetPanel
              panelX={panelX}
              contentOpacity={contentOpacity}
              header={
                <>
                  <span className="truncate font-mono text-label font-medium text-fg-muted">
                    {pr.repo}
                  </span>
                  <span className="mr-auto font-mono text-label text-fg-muted">
                    {prNumberLabel(pr)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Close pull request"
                    onClick={onClose}
                  >
                    <Icon icon={X} />
                  </Button>
                </>
              }
            >
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
                <Dialog.Title className="text-lg leading-snug font-semibold wrap-anywhere text-fg">
                  {snapshot?.title ??
                    (failed ? "Couldn't load pull request" : "Loading pull request…")}
                </Dialog.Title>
                <div className="mt-3 flex items-center gap-2 text-label text-fg-muted">
                  {state}
                  {snapshot?.author && <span>by {snapshot.author}</span>}
                </div>
                <dl className="my-5 border-y border-line py-2 text-label text-fg">
                  {snapshot && (
                    <>
                      <Detail label="Branches">
                        <span className="font-mono">
                          {snapshot.headBranch} → {snapshot.baseBranch}
                        </span>
                      </Detail>
                      <Detail label="Checks">
                        {snapshot.passedChecks + snapshot.failedChecks + snapshot.pendingChecks ===
                        0 ? (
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
            </SheetPanel>
          </Dialog.Popup>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
