import { BotAvatar, ThreadAttachment } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import type { ComposerEmbed, EmbedOf } from "./composerEmbeds.ts";

export const COMPOSER_DRAFT_EMBED_BUDGET = 200_000;

export const DraftImage = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.optionalKey(Schema.String),
  sizeBytes: Schema.optionalKey(Schema.Number),
  at: Schema.Number,
});
export type DraftImage = typeof DraftImage.Type;

const contextFields = {
  kind: Schema.Literal("context"),
  id: Schema.String,
  key: Schema.String,
  label: Schema.String,
  path: Schema.optionalKey(Schema.String),
  subtitle: Schema.optionalKey(Schema.String),
  token: Schema.String,
};

const StoredEmbed = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("file"),
    id: Schema.String,
    name: Schema.String,
    mimeType: Schema.optionalKey(Schema.String),
    sizeBytes: Schema.Number,
    attachment: ThreadAttachment,
  }),
  Schema.Struct({
    kind: Schema.Literal("skill"),
    id: Schema.String,
    skillId: Schema.String,
    command: Schema.String,
    name: Schema.String,
    description: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("command"),
    id: Schema.String,
    command: Schema.Literal("plan"),
    label: Schema.String,
  }),
  Schema.Struct({
    ...contextFields,
    target: Schema.Literals(["thread", "folder", "file"]),
  }),
  Schema.Struct({
    ...contextFields,
    target: Schema.Literal("agent"),
    avatar: Schema.optionalKey(BotAvatar),
  }),
  Schema.Struct({
    kind: Schema.Literal("lens"),
    id: Schema.String,
    label: Schema.String,
    appName: Schema.String,
    windowTitle: Schema.String,
    noteCount: Schema.Number,
    prompt: Schema.String,
    sizeBytes: Schema.Number,
    previewUrl: Schema.NullOr(Schema.String),
    attachment: ThreadAttachment,
  }),
  Schema.Struct({
    kind: Schema.Literal("snippet"),
    id: Schema.String,
    label: Schema.String,
    content: Schema.String,
    lineCount: Schema.Number,
  }),
]);

export const DraftEmbed = Schema.Struct({
  at: Schema.Number,
  imagesBefore: Schema.Number,
  embed: StoredEmbed,
});
export type DraftEmbed = typeof DraftEmbed.Type;

type DraftChip =
  | { readonly kind: "image"; readonly at: number; readonly image: DraftImage }
  | { readonly kind: "embed"; readonly at: number; readonly embed: DraftEmbed };

export const toDraftEmbed = (
  embed: Exclude<ComposerEmbed, EmbedOf<"image">>,
  at: number,
  imagesBefore: number,
): DraftEmbed => ({ at, imagesBefore, embed });

const draftEmbedContentSize = ({ embed }: DraftEmbed): number => {
  if (embed.kind === "snippet") return embed.content.length;
  if (embed.kind === "lens") return embed.prompt.length;
  if (embed.kind === "file") return embed.attachment.content?.length ?? 0;

  return 0;
};

export const fitDraftEmbeds = (
  embeds: ReadonlyArray<DraftEmbed>,
  textLength: number,
): ReadonlyArray<DraftEmbed> => {
  let budget = COMPOSER_DRAFT_EMBED_BUDGET;

  return embeds.filter((embed) => {
    const size = draftEmbedContentSize(embed);
    if (embed.at > textLength || size > budget) return false;
    budget -= size;

    return true;
  });
};

export const orderDraftChips = (
  images: ReadonlyArray<DraftImage>,
  embeds: ReadonlyArray<DraftEmbed>,
): ReadonlyArray<DraftChip> => {
  const chips: DraftChip[] = [];
  let next = 0;
  const takeImagesUntil = (count: number) => {
    for (; next < Math.min(count, images.length); next += 1) {
      const image = images[next];
      if (image !== undefined) chips.push({ kind: "image", at: image.at, image });
    }
  };

  for (const embed of embeds) {
    takeImagesUntil(embed.imagesBefore);
    chips.push({ kind: "embed", at: embed.at, embed });
  }
  takeImagesUntil(images.length);

  return chips;
};

interface DraftChips {
  readonly images: ReadonlyArray<DraftImage>;
  readonly embeds: ReadonlyArray<DraftEmbed>;
}

export const sameDraftChips = (a: DraftChips, b: DraftChips): boolean =>
  a.images.length === b.images.length &&
  a.embeds.length === b.embeds.length &&
  a.images.every((image, index) => image.id === b.images[index]?.id) &&
  a.embeds.every(({ embed, imagesBefore }, index) => {
    const other = b.embeds[index];

    return other?.embed.id === embed.id && other.imagesBefore === imagesBefore;
  });

export const sameDraftOffsets = (a: DraftChips, b: DraftChips): boolean =>
  a.images.every((image, index) => image.at === b.images[index]?.at) &&
  a.embeds.every((embed, index) => embed.at === b.embeds[index]?.at);

const SNIPPET_LABEL_RE = /(\d+)$/;

export const lastSnippetIndex = (placed: ReadonlyArray<{ readonly embed: ComposerEmbed }>) =>
  placed.reduce((last, { embed }) => {
    if (embed.kind !== "snippet") return last;
    const index = Number(SNIPPET_LABEL_RE.exec(embed.label)?.[1] ?? 0);

    return Math.max(last, index);
  }, 0);
