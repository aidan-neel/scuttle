import type { Agent } from "@scuttle/contracts";
import { type FocusEvent, type KeyboardEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import { ownerOf } from "./InboxFace.tsx";
import type { InboxEntry } from "./inboxModel.ts";
import { InboxRow } from "./InboxRow.tsx";
import { findVerdict, inboxCommandFor, type InboxVerdict } from "./inboxVerdicts.ts";
import { useNeedsYouJump } from "./needsYouJump.ts";
import type { VerdictRequest } from "./runVerdict.ts";
import { useInboxCursor } from "./useInboxCursor.ts";
import type { InboxVerdicts } from "./useInboxVerdicts.ts";

const PAGE = 6;

interface InboxListProps {
  readonly entries: ReadonlyArray<InboxEntry>;
  readonly agents: ReadonlyArray<Agent>;
  readonly parents: ReadonlyMap<string, Agent>;
  readonly verdicts: InboxVerdicts;
  readonly onOpen: (entry: InboxEntry) => void;
  readonly onEmptied: () => void;
}

interface Target {
  readonly id: string;
  readonly verdict: InboxVerdict;
}

/** The rows, their keys, and the one row at a time that is armed or being written to. */
export function InboxList({
  entries,
  agents,
  parents,
  verdicts,
  onOpen,
  onEmptied,
}: InboxListProps) {
  const listRef = useRef<HTMLUListElement | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [armed, setArmed] = useState<Target | null>(null);
  const [writingId, setWritingId] = useState<string | null>(null);
  const cursor = useInboxCursor({ list: listRef, entries, onEmptied });
  const shown = entries.slice(0, limit);

  useNeedsYouJump(cursor.wrapToNext);

  const give = (entry: InboxEntry, request: VerdictRequest, byKey: boolean) => {
    setArmed(null);
    cursor.followRemoval(byKey);
    void verdicts.give(entry, request).then((ok) => {
      if (ok) setWritingId((current) => (current === entry.id ? null : current));
    });
  };

  const decide = (entry: InboxEntry, verdict: InboxVerdict, byKey: boolean) => {
    const action = findVerdict(entry.item, verdict);
    if (action === undefined || verdicts.busy.has(entry.id)) return;
    if (verdict === "edit") {
      setArmed(null);
      setWritingId(entry.id);
      return;
    }
    if (verdict === "snooze") {
      cursor.followRemoval(byKey);
      verdicts.snooze(entry);
      return;
    }
    const confirmed = armed?.id === entry.id && armed.verdict === verdict;
    if (action.confirm !== null && !confirmed) {
      setArmed({ id: entry.id, verdict });
      return;
    }
    give(entry, { kind: verdict }, byKey);
  };

  const move = (by: 1 | -1) => {
    setArmed(null);
    const at = entries.findIndex((entry) => entry.id === cursor.current);
    if (by === 1 && at === limit - 1 && entries.length > limit) {
      const next = entries[limit];
      setLimit(limit + PAGE);
      if (next !== undefined) requestAnimationFrame(() => cursor.moveTo(next.id));
      return;
    }
    cursor.step(by);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const entry = entries.find((candidate) => candidate.id === cursor.current);
    if (event.defaultPrevented || entry === undefined) return;
    const modified = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
    if (event.key === "Enter" && !modified && target?.matches("[data-inbox-row]") === true) {
      event.preventDefault();
      onOpen(entry);
      return;
    }
    const command = inboxCommandFor({
      key: event.key,
      modified,
      composing: event.nativeEvent.isComposing,
      repeat: event.repeat,
      inField: isEditableElement(target),
    });
    if (command === null) return;
    // Every verdict key stops here, even one this row has no use for, so it never types into the composer.
    event.preventDefault();
    if (command.kind === "move") move(command.step);
    else if (cursor.isArmed()) decide(entry, command.verdict, true);
  };

  const onFocus = (event: FocusEvent<HTMLUListElement>) => {
    cursor.setFocused(true);
    const id = event.target.closest<HTMLElement>("[data-inbox-row]")?.dataset.inboxRow;
    if (id !== undefined && id !== cursor.current) setArmed(null);
    if (id !== undefined) cursor.setCursor(id);
  };

  const onBlur = (event: FocusEvent<HTMLUListElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    cursor.setFocused(false);
    setArmed(null);
  };

  const stopWriting = (entry: InboxEntry) => {
    setWritingId(null);
    cursor.moveTo(entry.id);
  };

  return (
    <>
      <ul
        ref={listRef}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        className="flex flex-col gap-0.5"
      >
        {shown.map((entry) => (
          <InboxRow
            key={entry.id}
            entry={entry}
            owner={ownerOf(entry.item, agents, parents)}
            tabStop={entry.id === cursor.current}
            active={cursor.focused && entry.id === cursor.current}
            armed={armed?.id === entry.id ? armed.verdict : null}
            writing={writingId === entry.id}
            busy={verdicts.busy.has(entry.id)}
            error={verdicts.errors[entry.id] ?? null}
            onVerdict={(verdict) => decide(entry, verdict, false)}
            onGive={(request) => give(entry, request, true)}
            onWrite={(writing) => (writing ? setWritingId(entry.id) : stopWriting(entry))}
            onOpen={() => onOpen(entry)}
          />
        ))}
      </ul>
      {entries.length > limit && (
        <div className="mt-1 px-3">
          <Button variant="ghost" size="md" onClick={() => setLimit(entries.length)}>
            Show {entries.length - limit} more
          </Button>
        </div>
      )}
    </>
  );
}
