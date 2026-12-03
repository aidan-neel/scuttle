import type { GithubIssueLink } from "@scuttle/contracts";
import { lookupEnum, parseStringArray } from "../rowDecoders.ts";

export interface GithubLinkColumns {
  readonly gl_host: string | null;
  readonly gl_owner: string | null;
  readonly gl_repo: string | null;
  readonly gl_number: number | null;
  readonly gl_node_id: string | null;
  readonly gl_remote_state: string | null;
  readonly gl_reason: string | null;
  readonly gl_remote_title: string | null;
  readonly gl_remote_body: string | null;
  readonly gl_remote_labels: string | null;
  readonly gl_base_title: string | null;
  readonly gl_base_body: string | null;
  readonly gl_base_labels: string | null;
  readonly gl_last_seen: string | null;
  readonly gl_gone_at: string | null;
  readonly gl_gone_reason: string | null;
}

export const GITHUB_LINK_COLUMNS = `
  gl.host AS gl_host, gl.owner AS gl_owner, gl.repo AS gl_repo, gl.number AS gl_number,
  gl.node_id AS gl_node_id, gl.remote_state AS gl_remote_state, gl.remote_state_reason AS gl_reason,
  gl.remote_title AS gl_remote_title, gl.remote_body AS gl_remote_body,
  gl.remote_labels_json AS gl_remote_labels, gl.base_title AS gl_base_title,
  gl.base_body AS gl_base_body, gl.base_labels_json AS gl_base_labels,
  gl.last_seen_at AS gl_last_seen, gl.gone_at AS gl_gone_at, gl.gone_reason AS gl_gone_reason`;

export const GITHUB_LINK_JOIN = "LEFT JOIN github_issue_links gl ON gl.issue_id = i.id";

const REMOTE_STATES = { open: "open", closed: "closed" } as const;
const CLOSE_REASONS = {
  completed: "completed",
  not_planned: "not_planned",
  duplicate: "duplicate",
} as const;
const GONE_REASONS = {
  deleted: "deleted",
  transferred: "transferred",
  replaced: "replaced",
} as const;

export const sameLabels = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((label, index) => label === b[index]);

export const githubLinkFromRow = (
  row: GithubLinkColumns & {
    readonly title: string;
    readonly description: string;
    readonly labels_json: string;
  },
): GithubIssueLink | undefined => {
  if (row.gl_host === null || row.gl_owner === null || row.gl_repo === null) return undefined;
  if (row.gl_number === null) return undefined;
  const labels = parseStringArray(row.labels_json);
  const remoteLabels = parseStringArray(row.gl_remote_labels ?? "[]");
  const baseLabels = parseStringArray(row.gl_base_labels ?? "[]");
  const remoteTitle = row.gl_remote_title ?? "";
  const remoteBody = row.gl_remote_body ?? "";
  const titleDiffers = row.title !== (row.gl_base_title ?? "") && row.title !== remoteTitle;
  const bodyDiffers =
    row.description !== (row.gl_base_body ?? "") && row.description !== remoteBody;
  const labelsDiffer = !sameLabels(labels, baseLabels) && !sameLabels(labels, remoteLabels);
  const remote = {
    ...(titleDiffers ? { title: remoteTitle } : {}),
    ...(bodyDiffers ? { description: remoteBody } : {}),
    ...(labelsDiffer ? { labels: remoteLabels } : {}),
  };
  const goneReason = lookupEnum(GONE_REASONS, row.gl_gone_reason);
  const closeReason = lookupEnum(CLOSE_REASONS, row.gl_reason);
  return {
    host: row.gl_host,
    owner: row.gl_owner,
    repo: row.gl_repo,
    number: row.gl_number,
    ...(row.gl_node_id !== null ? { nodeId: row.gl_node_id } : {}),
    remoteState: lookupEnum(REMOTE_STATES, row.gl_remote_state) ?? "open",
    ...(closeReason !== undefined ? { closeReason } : {}),
    lastSyncedAt: row.gl_last_seen ?? "",
    ...(row.gl_gone_at !== null && goneReason !== undefined
      ? { gone: { at: row.gl_gone_at, reason: goneReason } }
      : {}),
    ...(Object.keys(remote).length > 0 ? { remote } : {}),
  };
};
