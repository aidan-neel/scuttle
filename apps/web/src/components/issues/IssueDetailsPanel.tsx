import {
  ExternalLink as ExternalLinkIcon,
  Plus as PlusIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentIssue, UpdateIssueInput } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { openExternalLinkClick } from "@/components/git/gitApi.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IssueLabelsPicker } from "./IssuePropertyPickers.tsx";
import { IssueRelatedPicker } from "./IssueRelatedPicker.tsx";

const LINK_CLASS =
  "min-w-0 truncate rounded-chip text-fg underline-offset-2 outline-none hover:underline focus-visible:shadow-focus";
const ICON_BUTTON_CLASS =
  "grid size-7 shrink-0 cursor-pointer place-items-center rounded-control text-fg-muted outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus";
const EMPTY_CLASS =
  "min-w-0 cursor-pointer truncate rounded-chip text-left text-fg-muted outline-none hover:text-fg-secondary focus-visible:shadow-focus";

const displayUrl = (href: string) => {
  const url = URL.parse(href);
  return url === null ? href : `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
};

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3 py-1">
      <dt className="w-24 shrink-0 text-label text-fg-muted">{label}</dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1.5 text-label text-fg">{children}</dd>
    </div>
  );
}

interface IssueDetailsPanelProps {
  readonly issue: AgentIssue;
  readonly owner: Agent | undefined;
  readonly allIssues: ReadonlyArray<AgentIssue>;
  readonly onPatch: (patch: UpdateIssueInput) => void;
  readonly onSelectIssue: (issue: AgentIssue) => void;
}

export function IssueDetailsPanel({
  issue,
  owner,
  allIssues,
  onPatch,
  onSelectIssue,
}: IssueDetailsPanelProps) {
  const thread = useWorkspaceSelector((s) =>
    issue.assignedThreadId === undefined
      ? undefined
      : s.threads.find((candidate) => candidate.id === issue.assignedThreadId),
  );
  const agentWork = useWorkspaceSelector((s) => s.agentWork);
  const workers = Object.values(agentWork).flatMap((work) =>
    work.delegations.filter((delegation) => delegation.issueId === issue.id),
  );
  const related = issue.relatedIssueId
    ? allIssues.find((candidate) => candidate.id === issue.relatedIssueId)
    : undefined;
  const prHref = issue.prUrl;

  return (
    <dl className="divide-y divide-line">
      <Row label="Thread">
        {issue.assignedThreadId ? (
          <Link
            tabIndex={0}
            to="/threads/$threadId"
            params={{ threadId: issue.assignedThreadId }}
            className={LINK_CLASS}
          >
            {thread?.title ?? "Open thread"}
          </Link>
        ) : (
          <span className="text-fg-muted">None yet</span>
        )}
      </Row>
      {workers.map((worker) => (
        <Row key={worker.id} label="Worker">
          <Link
            tabIndex={0}
            to="/threads/$threadId"
            params={{ threadId: worker.childThreadId }}
            className={LINK_CLASS}
          >
            {worker.key ? (
              <span className="mr-1.5 font-mono text-fg-muted">{worker.key}</span>
            ) : null}
            {worker.title}
          </Link>
          <span className="shrink-0 text-meta text-fg-muted">{worker.status}</span>
        </Row>
      ))}
      {(issue.prNumber !== undefined || prHref !== undefined) && (
        <Row label="Pull request">
          {prHref ? (
            <a
              tabIndex={0}
              href={prHref}
              target="_blank"
              rel="noreferrer"
              onClick={openExternalLinkClick}
              className={cn(LINK_CLASS, "text-success")}
            >
              {issue.prNumber !== undefined ? `#${issue.prNumber}` : displayUrl(prHref)}
            </a>
          ) : (
            <span className="text-success">#{issue.prNumber}</span>
          )}
        </Row>
      )}
      <Row label="Related">
        <IssueRelatedPicker
          issue={issue}
          allIssues={allIssues}
          onChange={(relatedIssueId) => onPatch({ relatedIssueId, actor: "user" })}
          triggerClassName={
            related ? cn(LINK_CLASS, "flex-1 cursor-pointer text-left") : EMPTY_CLASS
          }
        >
          {related ? (
            <>
              <span className="mr-1.5 font-mono text-fg-muted">{related.key}</span>
              {related.title}
            </>
          ) : (
            "Link an issue"
          )}
        </IssueRelatedPicker>
        {related && (
          <>
            <button
              type="button"
              tabIndex={0}
              aria-label={`Open ${related.key}`}
              onClick={() => onSelectIssue(related)}
              className={ICON_BUTTON_CLASS}
            >
              <Icon icon={ExternalLinkIcon} className="size-[0.9375rem]" />
            </button>
            <button
              type="button"
              tabIndex={0}
              aria-label="Clear related issue"
              onClick={() => onPatch({ relatedIssueId: null, actor: "user" })}
              className={ICON_BUTTON_CLASS}
            >
              <Icon icon={XIcon} className="size-[0.9375rem]" />
            </button>
          </>
        )}
      </Row>
      {issue.externalUrl !== undefined && (
        <Row label="Link">
          <a
            tabIndex={0}
            href={issue.externalUrl}
            target="_blank"
            rel="noreferrer"
            onClick={openExternalLinkClick}
            className={cn(LINK_CLASS, "text-input")}
          >
            {displayUrl(issue.externalUrl)}
          </a>
        </Row>
      )}
      <Row label="Filed under">
        {owner ? (
          <Link
            tabIndex={0}
            to="/bots/$agentId"
            params={{ agentId: owner.id }}
            className={cn(LINK_CLASS, "flex items-center gap-1.5")}
          >
            <BotIdenticon avatar={botAvatarFor(owner)} size="sm" />
            {owner.name}
          </Link>
        ) : (
          <span className="text-fg-muted">Unknown Scuttlehead</span>
        )}
      </Row>
      <Row label="Labels">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {issue.labels.map((label) => (
            <span
              key={label}
              className="inline-flex h-7 max-w-full items-center gap-0.5 rounded-chip bg-fg/[0.06] pl-2 text-meta font-medium text-fg-secondary"
            >
              <span className="min-w-0 truncate">{label}</span>
              <button
                type="button"
                tabIndex={0}
                aria-label={`Remove ${label}`}
                onClick={() =>
                  onPatch({ labels: issue.labels.filter((item) => item !== label), actor: "user" })
                }
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
              >
                <Icon icon={XIcon} className="size-[0.6875rem]" />
              </button>
            </span>
          ))}
          <IssueLabelsPicker
            labels={issue.labels}
            onChange={(labels) => onPatch({ labels, actor: "user" })}
            className={ICON_BUTTON_CLASS}
            trigger={{
              label: "Add label",
              content: <Icon icon={PlusIcon} className="size-[0.9375rem]" />,
            }}
          />
        </div>
      </Row>
    </dl>
  );
}
