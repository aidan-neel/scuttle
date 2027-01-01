import {
  BellSnooze as SnoozeIcon,
  ChevronLeft as PreviousIcon,
  ChevronRight as NextIcon,
} from "@mynaui/icons-react";
import type { Agent } from "@scuttle/contracts";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogCloseButton,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import { cn } from "@/lib/utils.ts";
import { type RiskTier, RISK_LABEL } from "./commandRisk.ts";
import { DecisionFacts } from "./DecisionFacts.tsx";
import { DecisionQuestion } from "./DecisionQuestion.tsx";
import { InboxFace, ownerOf } from "./InboxFace.tsx";
import { type InboxEntry, type InboxItem, inboxTitle } from "./inboxModel.ts";
import {
  findVerdict,
  inboxCommandFor,
  type InboxVerdict,
  VERDICT_KEY,
  type VerdictAction,
  verdictActions,
} from "./inboxVerdicts.ts";
import { InlineReply } from "./InlineReply.tsx";
import type { VerdictRequest } from "./runVerdict.ts";
import type { DecisionQueue } from "./useDecisionQueue.ts";
import type { InboxVerdicts } from "./useInboxVerdicts.ts";

/** A decision that slides in can't take a press meant for the one that left. */
export const VERDICT_ARM_MS = 400;

const RISK_TONE: Record<RiskTier, string> = {
  low: "text-fg-muted",
  medium: "text-attention",
  high: "text-danger",
};

const OPEN_LABEL: Partial<Record<InboxItem["kind"], string>> = {
  issue: "Open issue",
  pull: "Open pull request",
  review: "Open review",
};

const REPLY_LABEL: Partial<Record<InboxItem["kind"], string>> = {
  approval: "What to do instead",
  issue: "Reply",
};

const projectOf = (item: InboxItem, owner: Agent | undefined): string | null => {
  switch (item.kind) {
    case "issue":
      return owner?.projectName ?? null;
    case "pull":
      return `${item.entry.projectName} #${item.entry.pull.number}`;
    case "review":
      return item.review.projectName;
    default:
      return item.thread.projectName;
  }
};

const contextOf = (
  { item, members }: InboxEntry,
  owner: Agent | undefined,
): ReadonlyArray<string> => {
  const who = members.length > 1 ? `${members.length} agents` : owner?.name;
  const subject = item.kind === "approval" && members.length === 1 ? item.subject : null;
  return [
    ...new Set([who, projectOf(item, owner), subject].flatMap((part) => (part ? [part] : []))),
  ];
};

function useArmed(slidIn: boolean): boolean {
  const [armed, setArmed] = useState(!slidIn);

  useEffect(() => {
    if (armed) return;
    const timer = setTimeout(() => setArmed(true), VERDICT_ARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  return armed;
}

function Pager({ queue, total }: { readonly queue: DecisionQueue; readonly total: number }) {
  if (total < 2) return null;
  return (
    <div className="flex h-7 shrink-0 items-center text-label text-fg-muted tabular-nums">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous"
        aria-keyshortcuts="K"
        tooltip="Previous (K)"
        disabled={queue.index <= 0}
        onClick={() => queue.step(-1)}
      >
        <Icon icon={PreviousIcon} />
      </Button>
      <span data-decision-position="" className="px-1">
        {queue.index + 1} of {total}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next"
        aria-keyshortcuts="J"
        tooltip="Next (J)"
        disabled={queue.index >= total - 1}
        onClick={() => queue.step(1)}
      >
        <Icon icon={NextIcon} />
      </Button>
    </div>
  );
}

interface DecisionPanelProps {
  readonly entry: InboxEntry;
  readonly owner: Agent | undefined;
  readonly queue: DecisionQueue;
  readonly total: number;
  readonly verdicts: InboxVerdicts;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly onOpen: (entry: InboxEntry) => void;
}

const isLead = ({ verdict }: VerdictAction) => verdict === "approve" || verdict === "retry";

function DecisionPanel({
  entry,
  owner,
  queue,
  total,
  verdicts,
  panelRef,
  onOpen,
}: DecisionPanelProps) {
  const { item } = entry;
  const [confirming, setConfirming] = useState<InboxVerdict | null>(null);
  const [writing, setWriting] = useState(false);
  const armed = useArmed(queue.slidIn);
  const actions = verdictActions(item);
  const lead = item.kind === "question" ? undefined : actions.find(isLead);
  const refuse = findVerdict(item, "reject");
  const canWrite = item.kind !== "question" && findVerdict(item, "edit") !== undefined;
  const busy = verdicts.busy.has(entry.id);
  const locked = busy || !armed;
  const error = verdicts.errors[entry.id];

  // The panel that left took the focus with it, and the keys only work from inside this one.
  useEffect(() => panelRef.current?.focus({ preventScroll: true }), [panelRef]);

  const give = (request: VerdictRequest) => {
    setConfirming(null);
    void verdicts.give(entry, request);
  };

  const decide = (verdict: InboxVerdict) => {
    const action = findVerdict(item, verdict);
    if (action === undefined || locked) return;
    if (verdict === "edit") {
      if (canWrite) setWriting(true);
      else panelRef.current?.querySelector("textarea")?.focus();
      return;
    }
    if (verdict === "snooze") {
      verdicts.snooze(entry);
      return;
    }
    if (action.confirm !== null && confirming !== verdict) {
      setConfirming(verdict);
      return;
    }
    give({ kind: verdict });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const command = inboxCommandFor({
      key: event.key,
      modified: event.metaKey || event.ctrlKey || event.altKey || event.shiftKey,
      composing: event.nativeEvent.isComposing,
      repeat: event.repeat,
      inField: isEditableElement(event.target instanceof HTMLElement ? event.target : null),
    });
    // Arrows still move between a question's choices and scroll a long body.
    if (command === null || event.key.startsWith("Arrow")) return;
    event.preventDefault();
    if (command.kind === "move") queue.step(command.step);
    else decide(command.verdict);
  };

  const verdictButton = (action: VerdictAction, primary: boolean) => {
    const asking = confirming === action.verdict && action.confirm !== null;
    const danger = asking && item.kind !== "pull";
    return (
      <Button
        key={action.verdict}
        variant={danger ? "destructive" : primary ? "keycap" : "secondary"}
        size="dialog"
        aria-keyshortcuts={VERDICT_KEY[action.verdict]}
        disabled={locked}
        onClick={() => decide(action.verdict)}
      >
        {asking ? action.confirm : action.label}
      </Button>
    );
  };

  const layout = (body: ReactNode, send: ReactNode) => (
    <div
      ref={panelRef}
      role="group"
      aria-label={inboxTitle(item)}
      tabIndex={-1}
      data-decision={entry.id}
      data-decision-kind={item.kind}
      aria-busy={busy || undefined}
      onKeyDown={onKeyDown}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      <header className="flex shrink-0 items-start gap-3 pt-4 pr-36 pl-5">
        <span className="flex h-6 items-center">
          <InboxFace item={item} owner={owner} />
        </span>
        <div className="min-w-0 flex-1">
          <DialogTitle className="leading-6 break-words">{inboxTitle(item)}</DialogTitle>
          <p className="mt-0.5 flex min-w-0 flex-wrap gap-x-1.5 text-label text-fg-muted">
            {contextOf(entry, owner).map((part, index) => (
              <span key={part} className="flex min-w-0 gap-1.5">
                {index > 0 && <span aria-hidden>·</span>}
                <span className="truncate">{part}</span>
              </span>
            ))}
            {item.kind === "approval" && (
              <span className={cn("flex gap-1.5", RISK_TONE[item.risk])}>
                <span aria-hidden className="text-fg-muted">
                  ·
                </span>
                {RISK_LABEL[item.risk]}
              </span>
            )}
          </p>
        </div>
      </header>
      <div className="flex min-h-24 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-5 pb-5">
        {body}
        {writing && (
          <InlineReply
            label={REPLY_LABEL[item.kind] ?? "Message the agent"}
            busy={busy}
            onSend={(text) => give({ kind: "steer", text })}
            onCancel={() => setWriting(false)}
          />
        )}
        {error !== undefined && <DialogAlert message={error} wrap />}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center gap-1.5 pt-1 pr-5 pb-5 pl-2">
        <Button variant="ghost" size="dialog" onClick={() => onOpen(entry)}>
          {OPEN_LABEL[item.kind] ?? "Open thread"}
        </Button>
        {canWrite && (
          <Button
            variant="ghost"
            size="dialog"
            aria-keyshortcuts="E"
            disabled={locked || writing}
            onClick={() => decide("edit")}
          >
            {findVerdict(item, "edit")?.label}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Snooze"
          aria-keyshortcuts="H"
          tooltip="Snooze for an hour (H)"
          disabled={locked}
          onClick={() => decide("snooze")}
        >
          <Icon icon={SnoozeIcon} />
        </Button>
        <div className="flex-1" />
        {refuse !== undefined && verdictButton(refuse, false)}
        {lead !== undefined ? verdictButton(lead, true) : send}
      </footer>
      <div className="absolute top-[0.875rem] right-11">
        <Pager queue={queue} total={total} />
      </div>
    </div>
  );

  if (item.kind !== "question") return layout(<DecisionFacts item={item} />, null);
  return (
    <DecisionQuestion
      item={item}
      busy={locked}
      onAnswer={(input) => give({ kind: "answer", input })}
    >
      {layout}
    </DecisionQuestion>
  );
}

/** One decision at a time, with everything it takes to make it. */
export function DecisionDialog({
  queue,
  total,
  agents,
  parents,
  verdicts,
  onOpen,
}: {
  readonly queue: DecisionQueue;
  readonly total: number;
  readonly agents: ReadonlyArray<Agent>;
  readonly parents: ReadonlyMap<string, Agent>;
  readonly verdicts: InboxVerdicts;
  readonly onOpen: (entry: InboxEntry) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { entry } = queue;

  return (
    <DialogShell
      open={entry !== null}
      onOpenChange={(open) => {
        if (!open) queue.close();
      }}
      initialFocus={panelRef}
      className="top-[14vh] max-h-[72vh] w-[min(37.5rem,calc(100vw-2rem))]"
    >
      <DialogCloseButton className="top-[0.9375rem] right-3.5" />
      {entry !== null && (
        <DecisionPanel
          key={`${entry.id}:${entry.item.kind}`}
          entry={entry}
          owner={ownerOf(entry.item, agents, parents)}
          queue={queue}
          total={total}
          verdicts={verdicts}
          panelRef={panelRef}
          onOpen={onOpen}
        />
      )}
    </DialogShell>
  );
}
