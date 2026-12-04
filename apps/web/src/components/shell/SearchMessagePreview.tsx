import type { ThreadSearchMatch } from "@scuttle/contracts";
import { searchTerms, wholeSearchTermPattern } from "@scuttle/shared/searchText";

const PROMPT_AUTHOR: Record<NonNullable<ThreadSearchMatch["origin"]>, string> = {
  user: "You",
  agent: "Agent",
  system: "Scuttle",
  bounce: "Agent",
};

const matchAuthor = (match: ThreadSearchMatch, botName: string | undefined): string => {
  switch (match.role) {
    case "title":
      return "Thread";
    case "assistant":
      return botName ?? "Assistant";
    case "user":
      return match.authorName ?? PROMPT_AUTHOR[match.origin ?? "user"];
  }
};

function HighlightText({ text, query }: { readonly text: string; readonly query: string }) {
  const pattern = wholeSearchTermPattern(searchTerms(query));
  if (!pattern) return <>{text}</>;

  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="rounded-[2px] bg-primary/18 px-0.5 font-medium text-fg">
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

export function SearchMessagePreview({
  match,
  query,
  botName,
}: {
  readonly match: ThreadSearchMatch;
  readonly query: string;
  readonly botName?: string | undefined;
}) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 truncate text-label font-medium text-fg">{match.threadTitle}</span>
        <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 text-[0.6875rem] leading-4 text-fg-muted">
          {matchAuthor(match, botName)}
        </span>
      </div>
      <p className="truncate text-meta text-fg-muted">
        <HighlightText text={match.snippet} query={query} />
      </p>
    </div>
  );
}
