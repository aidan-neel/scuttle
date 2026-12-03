import type { AgentIssue } from "@scuttle/contracts";
import type { LinkRecord } from "./linkStore.ts";
import type { RemoteIssue } from "./githubApi.ts";

export interface MergeResult {
  readonly issue: AgentIssue;
  readonly link: LinkRecord;
  readonly visibleChange: boolean;
}

const sameLabels = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((label, index) => label === b[index]);

const closedStateFor = (reason: string | null): "done" | "canceled" =>
  reason === "not_planned" || reason === "duplicate" ? "canceled" : "done";

export const mergeRemoteIssue = (input: {
  readonly issue: AgentIssue;
  readonly link: LinkRecord;
  readonly remote: RemoteIssue;
  readonly now: string;
}): MergeResult => {
  const { issue, link, remote, now } = input;

  const takeText = (local: string, base: string, theirs: string) => {
    if (local === base) return { value: theirs, base: theirs };
    if (local === theirs) return { value: local, base: theirs };
    return { value: local, base };
  };
  const title = takeText(issue.title, link.baseTitle, remote.title);
  const body = takeText(issue.description, link.baseBody, remote.body);
  let labels: ReadonlyArray<string> = issue.labels;
  let baseLabels = link.baseLabels;
  if (sameLabels(issue.labels, link.baseLabels)) {
    labels = remote.labels;
    baseLabels = remote.labels;
  } else if (sameLabels(issue.labels, remote.labels)) {
    baseLabels = remote.labels;
  }

  let state = issue.state;
  let closedLocalState = link.closedLocalState;
  if (remote.state === "closed" && link.remoteState === "open") {
    if (issue.state === "done" || issue.state === "canceled") {
      closedLocalState = null;
    } else {
      state = closedStateFor(remote.stateReason);
      closedLocalState = state === "done" || state === "canceled" ? state : null;
    }
  } else if (remote.state === "open" && link.remoteState === "closed") {
    if (closedLocalState !== null && issue.state === closedLocalState) state = "todo";
    closedLocalState = null;
  }

  const issueChanged =
    title.value !== issue.title ||
    body.value !== issue.description ||
    !sameLabels(labels, issue.labels) ||
    state !== issue.state ||
    issue.externalUrl !== remote.htmlUrl;

  const nextIssue: AgentIssue = issueChanged
    ? {
        ...issue,
        title: title.value,
        description: body.value,
        labels: [...labels],
        state,
        externalUrl: remote.htmlUrl,
        updatedAt: now,
      }
    : issue;

  const nextLink: LinkRecord = {
    ...link,
    nodeId: remote.nodeId,
    remoteState: remote.state,
    remoteStateReason: remote.state === "closed" ? remote.stateReason : null,
    remoteTitle: remote.title,
    remoteBody: remote.body,
    remoteLabels: remote.labels,
    baseTitle: title.base,
    baseBody: body.base,
    baseLabels,
    remoteUpdatedAt: remote.updatedAt,
    closedLocalState,
    lastSeenAt: now,
  };

  const linkVisible =
    link.remoteState !== nextLink.remoteState ||
    link.remoteTitle !== nextLink.remoteTitle ||
    link.remoteBody !== nextLink.remoteBody ||
    !sameLabels(link.remoteLabels, nextLink.remoteLabels) ||
    link.nodeId !== nextLink.nodeId;

  return { issue: nextIssue, link: nextLink, visibleChange: issueChanged || linkVisible };
};
