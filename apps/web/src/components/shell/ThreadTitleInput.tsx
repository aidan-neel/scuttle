import { THREAD_TITLE_MAX_LENGTH } from "@scuttle/contracts";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils.ts";

export const nextThreadTitle = (current: string, draft: string): string | null => {
  const next = draft.trim();
  return next.length === 0 || next === current ? null : next;
};

export function ThreadTitleInput({
  title,
  onDone,
  className,
}: {
  readonly title: string;
  readonly onDone: (title: string | null) => void;
  readonly className?: string;
}) {
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);
  const engagedRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    const engage = () => {
      engagedRef.current = true;
    };
    document.addEventListener("pointerdown", engage, true);
    document.addEventListener("keydown", engage, true);

    return () => {
      document.removeEventListener("pointerdown", engage, true);
      document.removeEventListener("keydown", engage, true);
    };
  }, []);

  const finish = (commit: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(commit ? nextThreadTitle(title, draft) : null);
  };

  // A closing menu returns focus to its trigger after this field mounts, so only a user-caused blur ends the edit.
  const handleBlur = () => {
    if (engagedRef.current) {
      finish(true);
      return;
    }

    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.key !== "Enter" && event.key !== "Escape") return;
    event.preventDefault();
    finish(event.key === "Enter");
  };

  return (
    <input
      ref={inputRef}
      type="text"
      value={draft}
      aria-label="Thread title"
      maxLength={THREAD_TITLE_MAX_LENGTH}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      className={cn(
        "min-w-0 rounded-chip bg-fg/6 px-1.5 text-fg caret-fg outline-none inset-ring inset-ring-fg/12 selection:bg-fg/20",
        className,
      )}
    />
  );
}
