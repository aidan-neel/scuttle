import type { PromptChip, ThreadAttachment } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import {
  type ComposerEmbed,
  createLensEmbed,
  restoreComposerEmbed,
  storedImageEmbed,
} from "@/components/home/composerEmbeds.ts";

/** Rebuilds the composer embed a sent chip came from, so the transcript draws the same chip. */
export function promptChipEmbed(
  chip: PromptChip,
  attachments: ReadonlyArray<ThreadAttachment>,
  id: string,
  slice = "",
): ComposerEmbed | null {
  switch (chip.kind) {
    case "image": {
      const attachment = attachments[chip.attachment];
      if (attachment === undefined) return null;
      const image = { ...attachment, id: attachment.id ?? id };
      return storedImageEmbed(image, attachment.id === undefined ? null : undefined);
    }
    case "lens": {
      const attachment = attachments[chip.attachment];
      if (attachment === undefined) return null;
      return createLensEmbed({
        label: chip.label,
        appName: "",
        windowTitle: chip.label,
        noteCount: chip.noteCount,
        prompt: slice,
        attachment,
      });
    }
    case "file": {
      const attachment = attachments[chip.attachment];
      if (attachment === undefined) return null;
      return {
        kind: "file",
        id,
        name: attachment.name,
        ...omitUndefined({ mimeType: attachment.mimeType }),
        sizeBytes: attachment.sizeBytes ?? attachment.content?.length ?? 0,
        attachment,
      };
    }
    case "snippet": {
      const attachment = attachments[chip.attachment];
      if (attachment === undefined) return null;
      return {
        kind: "snippet",
        id,
        label: attachment.name,
        content: attachment.content ?? "",
        lineCount: chip.lineCount,
      };
    }
    case "skill":
      return { ...chip, id, skillId: chip.command, description: "" };
    case "command":
      return { id, ...chip };
    case "context": {
      const { target, key, label } = chip;
      const fields = {
        kind: "context",
        id,
        key,
        label,
        token: label,
        ...omitUndefined({ path: chip.path }),
      } as const;
      return target === "agent"
        ? restoreComposerEmbed({ ...fields, target })
        : { ...fields, target };
    }
  }
}
