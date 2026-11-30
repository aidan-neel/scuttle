import type { Database } from "bun:sqlite";
import type { AgentIssue, ThreadAttachment, UploadedAttachment } from "@scuttle/contracts";
import { isAttachmentReferenced } from "../attachmentReferences.ts";
import { findStoredAttachment } from "../AttachmentService.ts";

export type ResolvedIssueAttachments =
  | { readonly kind: "ok"; readonly attachments: ReadonlyArray<UploadedAttachment> }
  | { readonly kind: "invalid"; readonly detail: string };

export const resolveIssueAttachments = (
  db: Database,
  ids: ReadonlyArray<string>,
): ResolvedIssueAttachments => {
  const attachments = new Map<string, UploadedAttachment>();
  for (const rawId of ids) {
    const stored = findStoredAttachment(db, rawId);
    if (!stored) {
      return {
        kind: "invalid",
        detail: `Image "${rawId}" was not found. Upload it again, then create the issue.`,
      };
    }
    const { attachment } = stored;
    if (isAttachmentReferenced(db, attachment.id)) {
      return {
        kind: "invalid",
        detail: `Image "${attachment.name}" already belongs to another message or issue. Upload a new copy.`,
      };
    }
    attachments.set(attachment.id, attachment);
  }
  return { kind: "ok", attachments: [...attachments.values()] };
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
