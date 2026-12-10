import type { EditorContent } from "./ComposerLexicalPlugins.tsx";
import { serializeComposerSegments } from "./composerSerialize.ts";
import { type PaletteTrigger, samePaletteTrigger } from "./useComposerPalette.ts";

type PlacedEmbeds = EditorContent["embeds"];

/** What the composer renders from its editor: whether it can send, its chips, and its trigger. */
export interface ComposerView {
  readonly hasDraft: boolean;
  readonly embeds: PlacedEmbeds;
  readonly trigger: PaletteTrigger | null;
}

export const EMPTY_VIEW: ComposerView = { hasDraft: false, embeds: [], trigger: null };

const sameEmbeds = (a: PlacedEmbeds, b: PlacedEmbeds) =>
  a === b ||
  (a.length === b.length &&
    a.every((placed, index) => {
      const other = b[index];
      return (
        other !== undefined && placed.nodeKey === other.nodeKey && placed.embed === other.embed
      );
    }));

/**
 * Typing plain text or moving the caret outside a trigger returns `current` itself, so the
 * composer only renders when what it shows changes.
 */
export const nextComposerView = (
  current: ComposerView,
  content: EditorContent,
  trigger: PaletteTrigger | null,
  contentChanged: boolean,
): ComposerView => {
  const hasDraft = contentChanged
    ? serializeComposerSegments(content.segments) !== null
    : current.hasDraft;
  const embeds =
    contentChanged && !sameEmbeds(current.embeds, content.embeds) ? content.embeds : current.embeds;
  const sameTrigger = samePaletteTrigger(current.trigger, trigger);
  if (hasDraft === current.hasDraft && embeds === current.embeds && sameTrigger) return current;

  return { hasDraft, embeds, trigger: sameTrigger ? current.trigger : trigger };
};
