import { MAX_ISSUE_ATTACHMENTS, type UploadedAttachment } from "@scuttle/contracts";
import { isImageFile, MAX_BATCH_FILES } from "@/components/home/composerEmbeds.ts";
import type { ScreenedFiles } from "@/components/home/useComposerFileIngest.ts";

export const ISSUE_IMAGE_TYPES = "image/png,image/jpeg,image/gif,image/webp";

export function screenIssueImages(
  files: ReadonlyArray<File>,
  attachedCount: number,
): ScreenedFiles {
  const images = files.filter(isImageFile);
  const room = Math.max(0, MAX_ISSUE_ATTACHMENTS - attachedCount);
  const accepted = images.slice(0, Math.min(MAX_BATCH_FILES, room));
  if (accepted.length < images.length) {
    return {
      accepted,
      error:
        room < MAX_BATCH_FILES
          ? `An issue can have up to ${MAX_ISSUE_ATTACHMENTS} images.`
          : `Add up to ${MAX_BATCH_FILES} images at a time.`,
    };
  }
  return {
    accepted,
    error: images.length < files.length ? "Only images can be attached to an issue." : null,
  };
}

export interface IssueImageDraft {
  readonly upload: (file: File) => Promise<UploadedAttachment>;
  readonly submit: <T>(keptIds: ReadonlyArray<string>, create: () => Promise<T>) => Promise<T>;
  readonly open: () => void;
  readonly discard: () => void;
}

export function createIssueImageDraft(io: {
  readonly upload: (file: File) => Promise<UploadedAttachment>;
  readonly remove: (id: string) => Promise<void>;
}): IssueImageDraft {
  const pending = new Set<string>();
  let discarded = false;
  let submitting = false;

  const remove = (ids: ReadonlyArray<string>) => {
    for (const id of ids) {
      pending.delete(id);
      io.remove(id).catch(() => console.warn("Could not delete an unused issue image.", id));
    }
  };

  const removeIfDiscarded = () => {
    if (discarded && !submitting) remove([...pending]);
  };

  return {
    upload: async (file) => {
      const uploaded = await io.upload(file);
      pending.add(uploaded.id);
      removeIfDiscarded();
      return uploaded;
    },
    submit: async (keptIds, create) => {
      const uploadedIds = [...pending];
      submitting = true;
      try {
        const created = await create();
        for (const id of keptIds) pending.delete(id);
        remove(uploadedIds.filter((id) => !keptIds.includes(id)));
        return created;
      } finally {
        submitting = false;
        removeIfDiscarded();
      }
    },
    open: () => {
      discarded = false;
    },
    discard: () => {
      discarded = true;
      removeIfDiscarded();
    },
  };
}
