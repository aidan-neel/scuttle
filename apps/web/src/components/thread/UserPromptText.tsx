import type { ThreadTurn } from "@scuttle/contracts";
import { Fragment, useState } from "react";
import type { EmbedOf } from "@/components/home/composerEmbeds.ts";
import { embedChipLook } from "@/components/home/embedChipLook.tsx";
import { InlineChip, InlineChipButton } from "@/components/ui/InlineChip.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { renderEntityText } from "./EntityHoverCards.tsx";
import { isImageAttachment, useImageLightbox } from "./ImageAttachments.tsx";
import { promptChipEmbed } from "./promptChipEmbeds.ts";
import { splitPromptChips } from "./promptChipParts.ts";
import { SentSnippetDialog } from "./SentSnippetDialog.tsx";

const USER_TEXT = { userPlainText: true };

const NO_ATTACHMENTS: NonNullable<ThreadTurn["attachments"]> = [];

/** A user's sent prompt, with each composer embed drawn as the chip it was, where it was. */
export function UserPromptText({ turn }: { readonly turn: ThreadTurn }) {
  const attachments = turn.attachments ?? NO_ATTACHMENTS;
  const images = attachments.filter(isImageAttachment);
  const parts = splitPromptChips(turn.userMessage, attachments.length, turn.promptChips ?? []);
  const lightbox = useImageLightbox(images);
  const [preview, setPreview] = useState<EmbedOf<"snippet"> | EmbedOf<"lens"> | null>(null);
  const previewFocus = useOpenerReturnFocus();

  if (parts.every((part) => part.kind === "text")) {
    return renderEntityText(turn.userMessage, turn.id, USER_TEXT);
  }

  return (
    <>
      {parts.map((part, index) => {
        const key = `${turn.id}:${index}`;
        if (part.kind === "text") {
          return <Fragment key={key}>{renderEntityText(part.text, key, USER_TEXT)}</Fragment>;
        }

        const embed = promptChipEmbed(part.chip, attachments, key, part.slice);
        if (embed === null) return null;

        const { title, ...look } = embedChipLook(embed, part.imageNumber);
        const chipProps = { ...look, title, "data-chip-kind": embed.kind };
        if (embed.kind === "snippet" || embed.kind === "lens") {
          return (
            <InlineChipButton
              key={key}
              {...chipProps}
              onClick={(event) => {
                previewFocus.rememberOpener(event.currentTarget);
                setPreview(embed);
              }}
            />
          );
        }

        const imageIndex = images.findIndex(({ id }) => id === embed.id);
        if (embed.kind === "image" && imageIndex >= 0) {
          return (
            <InlineChipButton
              key={key}
              {...chipProps}
              onClick={(event) => lightbox.open(imageIndex, event.currentTarget)}
            />
          );
        }

        return <InlineChip key={key} {...chipProps} />;
      })}
      {lightbox.lightbox}
      <SentSnippetDialog
        embed={preview}
        onClose={() => setPreview(null)}
        returnFocus={previewFocus.returnFocus}
      />
    </>
  );
}
