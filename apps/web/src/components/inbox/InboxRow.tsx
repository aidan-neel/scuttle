import {
  ArrowUpRight as OpenIcon,
  BellSnooze as SnoozeIcon,
  Pencil as SteerIcon,
} from "@mynaui/icons-react";
import type { Agent } from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { InboxFace } from "./InboxFace.tsx";
import { type InboxEntry, type InboxItem, inboxContext, inboxTitle } from "./inboxModel.ts";
import { InboxQuestion } from "./InboxQuestion.tsx";
import { InboxRowDetail } from "./InboxRowDetail.tsx";
import {
  type InboxVerdict,
  VERDICT_KEY,
  type VerdictAction,
  verdictActions,
} from "./inboxVerdicts.ts";
import { InlineReply } from "./InlineReply.tsx";
import type { VerdictRequest } from "./runVerdict.ts";

interface InboxRowProps {
  readonly entry: InboxEntry;
  readonly owner: Agent | undefined;
  readonly tabStop: boolean;
  /** Keyboard focus is in this row, so its keys work. */
  readonly active: boolean;
  readonly armed: InboxVerdict | null;
  readonly writing: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onVerdict: (verdict: InboxVerdict) => void;
  readonly onGive: (request: VerdictRequest) => void;
  readonly onWrite: (writing: boolean) => void;
  readonly onOpen: () => void;
}

const REPLY_LABEL: Partial<Record<InboxItem["kind"], string>> = {
  approval: "What to do instead",
  issue: "Reply",
};

function KeyHint({ verdict }: { readonly verdict: InboxVerdict }) {
  return (
    <kbd aria-hidden className="font-sans opacity-55">
      {VERDICT_KEY[verdict]}
    </kbd>
  );
}

const variantFor = (action: VerdictAction, lead: boolean, armed: boolean, item: InboxItem) => {
  if (armed && item.kind !== "pull") return "destructive";
  return lead ? "keycap" : "secondary";
};

export function InboxRow({
  entry,
  owner,
  tabStop,
  active,
  armed,
  writing,
  busy,
  error,
  onVerdict,
  onGive,
  onWrite,
  onOpen,
}: InboxRowProps) {
  const { item } = entry;
  const title = inboxTitle(item);
  const context = inboxContext(entry);
  const actions = verdictActions(item);
  const isQuestion = item.kind === "question";
  const labelled = actions.filter(
    ({ verdict }) =>
      verdict !== "snooze" && verdict !== "edit" && !(isQuestion && verdict === "approve"),
  );
  // Refusals sit left of the answer they refuse, so the lead button always ends the row.
  const ordered = labelled.toSorted(
    (a, b) => Number(b.verdict === "reject") - Number(a.verdict === "reject"),
  );
  const leadVerdict = labelled.find(({ verdict }) => verdict !== "reject")?.verdict;
  const canSteer = !isQuestion && actions.some(({ verdict }) => verdict === "edit");

  return (
    <li
      data-inbox-row={entry.id}
      data-inbox-kind={item.kind}
      tabIndex={tabStop ? 0 : -1}
      aria-label={context === null ? title : `${title}, ${context}`}
      aria-busy={busy || undefined}
      className={cn(
        "group/row flex gap-x-3 gap-y-2 rounded-card px-3 py-2.5 outline-none max-sm:flex-wrap transition-colors duration-(--dur-hover) ease-hover",
        active ? "bg-fg/6" : "hover:bg-fg/4",
      )}
    >
      <InboxFace item={item} owner={owner} />
      <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-2rem)]">
        <div className="flex min-w-0 items-baseline gap-2">
          <button
            type="button"
            tabIndex={-1}
            onClick={onOpen}
            className="min-w-0 shrink-0 max-w-full cursor-pointer truncate rounded-[0.25rem] text-left text-body font-medium text-fg outline-none focus-visible:shadow-focus"
          >
            {title}
          </button>
          {context !== null && (
            <span className="min-w-0 truncate text-label text-fg-muted tabular-nums">
              {context}
            </span>
          )}
        </div>
        <InboxRowDetail item={item} full={active} />
        {isQuestion ? (
          <InboxQuestion
            key={item.approval.id}
            item={item}
            busy={busy}
            writing={writing}
            keyed={active}
            onWrite={() => onWrite(true)}
            onStopWriting={() => onWrite(false)}
            onAnswer={(input) => onGive({ kind: "answer", input })}
          />
        ) : (
          writing && (
            <InlineReply
              label={REPLY_LABEL[item.kind] ?? "Message the agent"}
              busy={busy}
              onSend={(text) => onGive({ kind: "steer", text })}
              onCancel={() => onWrite(false)}
            />
          )
        )}
        {error !== null && (
          <p role="alert" className="mt-1 text-label text-danger">
            {error}
          </p>
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-1.5 max-sm:w-full max-sm:justify-end">
        <div className="flex items-center opacity-0 transition-opacity duration-(--dur-hover) group-focus-within/row:opacity-100 group-hover/row:opacity-100 group-focus/row:opacity-100 pointer-coarse:opacity-100">
          {canSteer && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={item.kind === "issue" ? "Reply" : "Steer"}
              aria-keyshortcuts="E"
              tooltip={item.kind === "issue" ? "Reply (E)" : "Steer (E)"}
              disabled={busy}
              onClick={() => onVerdict("edit")}
            >
              <Icon icon={SteerIcon} />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label="Snooze"
            aria-keyshortcuts="H"
            tooltip="Snooze for an hour (H)"
            disabled={busy}
            onClick={() => onVerdict("snooze")}
          >
            <Icon icon={SnoozeIcon} />
          </Button>
          {leadVerdict !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open"
              tooltip="Open (Enter)"
              onClick={onOpen}
            >
              <Icon icon={OpenIcon} />
            </Button>
          )}
        </div>
        {ordered.map((action) => {
          const isArmed = armed === action.verdict && action.confirm !== null;
          return (
            <Button
              key={action.verdict}
              variant={variantFor(action, action.verdict === leadVerdict, isArmed, item)}
              size="md"
              aria-keyshortcuts={VERDICT_KEY[action.verdict]}
              disabled={busy}
              onClick={() => onVerdict(action.verdict)}
            >
              {isArmed ? action.confirm : action.label}
              {active && !writing && <KeyHint verdict={action.verdict} />}
            </Button>
          );
        })}
        {leadVerdict === undefined && !isQuestion && (
          <Button variant="keycap" size="md" onClick={onOpen}>
            Open
          </Button>
        )}
      </div>
    </li>
  );
}
