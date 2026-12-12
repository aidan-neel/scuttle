import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import type { RefObject } from "react";
import { cn } from "@/lib/utils";
import { COMPOSER_INLINE_EDITOR } from "./ComposerBottomBar.tsx";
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

interface ComposerEditorFieldProps {
  readonly inputRef: RefObject<HTMLDivElement | null>;
  readonly id: string;
  readonly ariaLabel: string;
  readonly placeholder: string;
  readonly compact: boolean;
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
  compact,
  palette,
  onFocusChange,
  onPreviewEmbed,
  embeds,
}: ComposerEditorFieldProps) {
  return (
    <EmbedTokenContext
      value={{ onPreview: onPreviewEmbed, imageNumbers: numberImageEmbeds(embeds) }}
    >
      <div className={cn("relative min-w-0 basis-full", compact && COMPOSER_INLINE_EDITOR)}>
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
                "block w-full overflow-x-hidden overflow-y-auto px-3.5 text-prompt break-words whitespace-pre-wrap text-fg caret-fg outline-none",
                compact
                  ? "max-h-[12.5rem] min-h-11 pt-2.5 pb-1 @lg/composer:px-1.5 @lg/composer:py-[0.6875rem]"
                  : "max-h-[13.75rem] min-h-[4.3125rem] pt-[0.9375rem] pb-1.5",
              )}
            />
          }
          placeholder={
            <div
              className={cn(
                "pointer-events-none absolute right-3.5 left-3.5 truncate text-prompt text-fg-muted select-none",
                compact
                  ? "top-2.5 @lg/composer:inset-x-1.5 @lg/composer:top-[0.6875rem]"
                  : "top-[0.9375rem]",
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
