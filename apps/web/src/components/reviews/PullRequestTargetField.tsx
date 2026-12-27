import { Check as CheckIcon } from "@mynaui/icons-react";
import { type Ref, useId } from "react";
import type { PullRequestEntry } from "@/components/pulls/pullRequestGroups.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { matchPullRequests, resolvePullRequest } from "./newReviewDraft.ts";
import { DIALOG_FIELD } from "./dialogField.ts";

const listNote = (loading: boolean, entries: number, matches: number): string | null => {
  if (loading) return "Loading pull requests";
  if (entries === 0) return "No open pull requests";
  return matches === 0 ? "No open pull request matches" : null;
};

/** One field that takes a number, a link or words from a title, over the open pull requests. */
export function PullRequestTargetField({
  entries,
  loading,
  query,
  onChange,
  inputRef,
}: {
  readonly entries: ReadonlyArray<PullRequestEntry>;
  readonly loading: boolean;
  readonly query: string;
  readonly onChange: (query: string) => void;
  readonly inputRef: Ref<HTMLInputElement>;
}) {
  const listId = useId();
  const picked = resolvePullRequest(entries, query);
  const matches = picked === null ? matchPullRequests(entries, query) : entries;
  const note = listNote(loading && entries.length === 0, entries.length, matches.length);

  return (
    <div className="flex flex-col gap-1.5">
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Number, link or title"
        aria-label="Pull request"
        aria-controls={listId}
        autoComplete="off"
        spellCheck={false}
        className={cn(DIALOG_FIELD, "h-9 shrink-0")}
      />
      {note !== null ? (
        <p id={listId} role="status" className="px-3 py-2 text-label text-fg-muted">
          {note}
        </p>
      ) : (
        <ul
          id={listId}
          aria-label="Open pull requests"
          className="scrollbar-thin -mx-1 flex max-h-40 flex-col gap-px overflow-y-auto px-1 py-0.5"
        >
          {matches.map((entry) => {
            const active = entry.key === picked?.key;
            return (
              <li key={entry.key}>
                <button
                  type="button"
                  tabIndex={0}
                  aria-pressed={active}
                  onClick={() => onChange(`#${entry.pull.number}`)}
                  className={cn(
                    "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-control px-2 text-left text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
                    active
                      ? "bg-fg/8 text-fg"
                      : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
                  )}
                >
                  <span className="w-10 shrink-0 text-fg-muted tabular-nums">
                    #{entry.pull.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{entry.pull.title}</span>
                  {active && <Icon icon={CheckIcon} className="size-4 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
