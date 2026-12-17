import type { Database } from "bun:sqlite";
import {
  type AgentIssue,
  MAX_ISSUE_ATTACHMENTS,
  type ThreadAttachment,
  type UploadedAttachment,
} from "@scuttle/contracts";
import { findStoredAttachment } from "../AttachmentService.ts";
import { readIssueById, updateIssueAttachmentsRow } from "./agentIssueStore.ts";

type ResolvedIssueAttachments =
  | { readonly kind: "ok"; readonly attachments: ReadonlyArray<UploadedAttachment> }
  | { readonly kind: "invalid"; readonly detail: string };

export const resolveIssueAttachments = (
  db: Database,
  ids: ReadonlyArray<string>,
  unreferenced: ReadonlySet<string>,
): ResolvedIssueAttachments => {
  const attachments = new Map<string, UploadedAttachment>();
  for (const rawId of ids) {
    const stored = findStoredAttachment(db, rawId);
    if (!stored || stored.attachment.kind !== "image") {
      return {
        kind: "invalid",
        detail: `Image "${rawId}" was not found. Upload it again.`,
      };
    }
    const { attachment } = stored;
    if (!unreferenced.has(attachment.id)) {
      return {
        kind: "invalid",
        detail: `Image "${attachment.name}" already belongs to another message or issue. Upload a new copy.`,
      };
    }
    attachments.set(attachment.id, attachment);
  }
  return { kind: "ok", attachments: [...attachments.values()] };
};

type AttachedIssueImages =
  | { readonly kind: "attached"; readonly added: number }
  | { readonly kind: "not-found" }
  | { readonly kind: "invalid"; readonly detail: string };

/** Synchronous so the issue and images it checks can't change before the write. */
export const attachIssueImages = (
  db: Database,
  agentId: string,
  issueId: string,
  ids: ReadonlyArray<string>,
  unreferenced: ReadonlySet<string>,
): AttachedIssueImages => {
  const issue = readIssueById(db, agentId, issueId);
  if (!issue) return { kind: "not-found" };
  const resolved = resolveIssueAttachments(db, ids, unreferenced);
  if (resolved.kind === "invalid") return resolved;

  const attachments = [...(issue.attachments ?? []), ...resolved.attachments];
  if (attachments.length > MAX_ISSUE_ATTACHMENTS) {
    return {
      kind: "invalid",
      detail: `An issue can have up to ${MAX_ISSUE_ATTACHMENTS} images.`,
    };
  }
  updateIssueAttachmentsRow(db, { ...issue, attachments, updatedAt: new Date().toISOString() });
  return { kind: "attached", added: resolved.attachments.length };
};

export interface IssueAttachmentFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly path: string;
}

export const issueAttachmentFiles = (
  db: Database,
  issue: AgentIssue,
): ReadonlyArray<IssueAttachmentFile> =>
  (issue.attachments ?? []).flatMap(({ id }) => {
    const stored = findStoredAttachment(db, id);
    return stored
      ? [
          {
            id,
            name: stored.attachment.name,
            mimeType: stored.attachment.mimeType,
            path: stored.path,
          },
        ]
      : [];
  });

export const describeIssueAttachments = (
  db: Database,
  issue: AgentIssue,
): ReadonlyArray<string> => {
  const files = issueAttachmentFiles(db, issue);
  return files.length === 0
    ? []
    : ["", "Attached images:", ...files.map((file) => `- ${file.name}: \`${file.path}\``)];
};

export const issueTurnAttachments = (
  issue: AgentIssue | null,
): { readonly attachments?: ReadonlyArray<ThreadAttachment> } =>
  issue?.attachments && issue.attachments.length > 0
    ? {
        attachments: issue.attachments.map(({ url: _url, ...attachment }) => attachment),
      }
    : {};

export const issueAttachmentIds = (issues: ReadonlyArray<AgentIssue>): ReadonlyArray<string> =>
  issues.flatMap((issue) => issue.attachments?.map(({ id }) => id) ?? []);
