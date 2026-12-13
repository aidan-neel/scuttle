const SUMMARY_LIMIT = 280;

export interface TurnErrorParts {
  readonly summary: string;
  readonly detail: string;
}

/**
 * The first line reads as the message and the rest as technical detail. A first line too long to
 * read as a sentence is a dump, so all of it goes to the detail.
 */
export const splitTurnError = (error: string): TurnErrorParts => {
  const text = error.trim();
  const newline = text.indexOf("\n");
  const summary = newline === -1 ? text : text.slice(0, newline).trim();
  if (summary.length > SUMMARY_LIMIT) return { summary: "", detail: text };

  const rest = newline === -1 ? "" : text.slice(newline + 1);

  return { summary, detail: rest.replace(/^\s*\n/, "").trimEnd() };
};

export function TurnFailureMessage({ error }: { readonly error: string }) {
  const { summary, detail } = splitTurnError(error);

  return (
    <div data-turn-error="" className="flex flex-col gap-2 pr-1 pl-5.5">
      {summary.length > 0 && (
        <p className="text-label text-pretty wrap-anywhere text-fg-secondary select-text">
          {summary}
        </p>
      )}
      {detail.length > 0 && (
        <pre
          data-turn-error-detail=""
          tabIndex={0}
          aria-label="Error details"
          className="max-h-48 overflow-auto rounded-control bg-chrome/70 px-2.5 py-2 font-mono text-[0.75rem] leading-[1.5] whitespace-pre-wrap wrap-anywhere text-fg-muted outline-none select-text focus-visible:shadow-[inset_0_0_0_2px_color-mix(in_oklch,var(--color-primary)_52%,transparent)]"
        >
          {detail}
        </pre>
      )}
    </div>
  );
}
