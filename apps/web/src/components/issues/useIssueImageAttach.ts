import { describeApiError } from "@scuttle/client-runtime";
import type { AgentIssue } from "@scuttle/contracts";
import { useState } from "react";
import { deleteImageAttachment } from "@/components/home/composerEmbeds.ts";
import { useComposerFileIngest } from "@/components/home/useComposerFileIngest.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { screenIssueImages } from "./issueImages.ts";

export function useIssueImageAttach(issue: AgentIssue) {
  const { updateIssue } = useWorkspaceActions();
  const [attachingCount, setAttachingCount] = useState(0);
  const [attachError, setAttachError] = useState<string | null>(null);

  const attach = async (ids: ReadonlyArray<string>) => {
    setAttachingCount((n) => n + 1);
    try {
      await updateIssue(issue.agentId, issue.id, { addAttachmentIds: ids, actor: "user" });
    } catch (err) {
      setAttachError(describeApiError(err, "The images were not attached."));
      for (const id of ids) {
        deleteImageAttachment(id).catch(() =>
          console.warn("Could not delete an unattached issue image.", id),
        );
      }
    } finally {
      setAttachingCount((n) => n - 1);
    }
  };

  const ingest = useComposerFileIngest({
    screenFiles: (files) => screenIssueImages(files, issue.attachments?.length ?? 0),
    insertEmbeds: (embeds) => {
      ingest.revokeBlobUrls();
      const ids = embeds.flatMap((embed) =>
        embed.kind === "image" && embed.attachment.id ? [embed.attachment.id] : [],
      );
      if (ids.length > 0) void attach(ids);
    },
  });

  return {
    addImages: (files: ReadonlyArray<File>) => {
      setAttachError(null);
      void ingest.addFiles(files);
    },
    uploadingCount: ingest.uploadingCount + attachingCount,
    uploadError: attachError ?? ingest.uploadError,
    clearUploadError: () => {
      setAttachError(null);
      ingest.clearUploadError();
    },
  };
}
