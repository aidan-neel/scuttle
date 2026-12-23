import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import type { RefObject } from "react";
import { cn } from "@/lib/utils";
import { EmbedTokenContext, numberImageEmbeds } from "./ComposerEmbedNode.tsx";
import type { EditorContent } from "./ComposerLexicalPlugins.tsx";

// macOS WebKit autocorrect and macOS 15 inline predictions rewrite "mul(" to "multiple(". React
// has no writingSuggestions prop, so only the lowercase spelling reaches the DOM without a warning.
export const COMPOSER_TYPING_PROPS = {
  spellCheck: false,
  autoCorrect: "off",
  autoCapitalize: "off",
  writingsuggestions: "false",
} as const;

/** The draft beside its controls, or on a taller row of its own above them. */
export type EditorRoom = "inline" | "tall";

/** The type and padding of the draft in each room. */
export const EDITOR_ROOM: Readonly<Record<EditorRoom, string>> = {
  inline: "min-h-11 px-2 py-[0.6875rem] text-prompt",
  tall: "min-h-16 px-4 pt-3.5 pb-2 text-[0.9375rem] leading-[1.375rem]",
};
const PLACEHOLDER: Readonly<Record<EditorRoom, string>> = {
  inline: "inset-x-2 top-[0.6875rem] text-prompt",
  tall: "inset-x-4 top-3.5 text-[0.9375rem] leading-[1.375rem]",
};

interface ComposerEditorFieldProps {
  readonly inputRef: RefObject<HTMLDivElement | null>;
  readonly id: string;
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly room: EditorRoom;
  /** The open palette's listbox and its active option, or null while it is closed. */
  readonly palette: { readonly listboxId: string; readonly activeOptionId: string } | null;
  readonly onFocusChange: (focused: boolean) => void;
  readonly onPreviewEmbed: (nodeKey: string) => void;
  readonly embeds: EditorContent["embeds"];
}

/** The composer's editable draft: a combobox over the palette, with its placeholder. */
export function ComposerEditorField({
  inputRef,
  id,
  ariaLabel,
  placeholder,
  room,
  palette,
  onFocusChange,
  onPreviewEmbed,
  embeds,
}: ComposerEditorFieldProps) {
  return (
    <EmbedTokenContext
      value={{ onPreview: onPreviewEmbed, imageNumbers: numberImageEmbeds(embeds) }}
    >
      <div className="relative min-w-0">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              ref={inputRef}
              id={id}
              data-composer-input=""
              role="combobox"
              aria-label={ariaLabel}
              aria-multiline
              aria-autocomplete="list"
              aria-expanded={palette !== null}
              aria-controls={palette?.listboxId}
              aria-activedescendant={palette?.activeOptionId}
              {...COMPOSER_TYPING_PROPS}
              onFocus={() => onFocusChange(true)}
              onBlur={() => onFocusChange(false)}
              // Never promote this editable to its own compositing layer: WebKit stops painting
              // the caret of an editable that sits on one.
              className={cn(
                "block max-h-[12.5rem] w-full overflow-x-hidden overflow-y-auto break-words whitespace-pre-wrap text-fg caret-fg outline-none",
                EDITOR_ROOM[room],
              )}
            />
          }
          placeholder={
            <div
              className={cn(
                "pointer-events-none absolute truncate text-fg-muted select-none",
                PLACEHOLDER[room],
              )}
            >
              {placeholder}
            </div>
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
    </EmbedTokenContext>
  );
}
