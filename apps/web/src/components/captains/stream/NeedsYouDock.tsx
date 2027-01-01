import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CornerDownLeft,
} from "@mynaui/icons-react";
import type { AnswerThreadAskRequest, ThreadAsk } from "@scuttle/contracts";
import type { ThreadAskId } from "@scuttle/shared/ids";
import { type KeyboardEvent, type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { DockShell, NeedsYouDiamond } from "../primitives/index.ts";
import {
  answerRequest,
  askAfter,
  type AskDraft,
  type AskDrafts,
  draftFor,
  withDraft,
} from "./askDrafts.ts";
import { dockKey } from "./dockKeys.ts";
import { NeedsYouQuestion } from "./NeedsYouQuestion.tsx";
import { useDockFocus } from "./useDockFocus.ts";

export const ANSWER_PLACEHOLDER = "Or type your own answer";

/** Binds the nested composer to the open question while it accepts a typed answer. */
export interface AnswerBinding {
  readonly placeholder: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly onSubmit: () => void;
}

interface NeedsYouDockProps {
  readonly asks: ReadonlyArray<ThreadAsk>;
  /** The question on show, or null when the dock is collapsed. */
  readonly openAskId: ThreadAskId | null;
  readonly onOpenAskChange: (askId: ThreadAskId | null) => void;
  readonly onResolve: (askId: ThreadAskId, answer: AnswerThreadAskRequest) => Promise<unknown>;
  /**
   * Called with null while the composer should act as the plain thread composer. It sits on the
   * dock's own surface and stays mounted while questions open, collapse and run out.
   */
  readonly composer?: (answer: AnswerBinding | null) => ReactNode;
  /** The app's own composer draws its surface and sends typed answers itself. */
  readonly liveComposer?: boolean;
  readonly className?: string;
}

export function NeedsYouDock({
  asks,
  openAskId,
  onOpenAskChange,
  onResolve,
  composer,
  liveComposer = false,
  className,
}: NeedsYouDockProps) {
  const [drafts, setDrafts] = useState<AskDrafts>(new Map());
  const [resolved, setResolved] = useState<ReadonlySet<ThreadAskId>>(new Set());
  const [sending, setSending] = useState(false);
  const [failedId, setFailedId] = useState<ThreadAskId | null>(null);
  const root = useDockFocus(openAskId);

  const pending = asks.filter((ask) => ask.status === "pending" && !resolved.has(ask.id));
  const index = pending.findIndex((ask) => ask.id === openAskId);
  const ask = pending[index];
  const first = pending[0];

  const frame = (
    answering: AnswerBinding | null,
    content: ReactNode,
    onKeyDown?: (event: KeyboardEvent) => void,
  ) => (
    <div
      ref={root}
      data-dock-frame=""
      tabIndex={-1}
      onKeyDownCapture={onKeyDown}
      className={cn("rounded-dock outline-none focus-visible:shadow-focus", className)}
    >
      <DockShell
        label={first === undefined ? "Message" : "Needs you"}
        composer={composer?.(answering)}
        bareComposer={liveComposer}
        className={first === undefined ? "border-0 bg-transparent p-0" : ""}
      >
        {content}
      </DockShell>
    </div>
  );

  if (first === undefined) return composer === undefined ? null : frame(null, null);

  if (ask === undefined) {
    return frame(
      null,
      <button
        type="button"
        tabIndex={0}
        aria-expanded={false}
        onClick={() => onOpenAskChange(first.id)}
        className="flex h-[2.125rem] cursor-pointer items-center gap-2 rounded-option pr-2.5 pl-2.5 text-label font-semibold text-attention outline-none transition-[background-color] duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus [&:not(:last-child)]:mb-1.5"
      >
        <NeedsYouDiamond size={11} />
        <span className="min-w-0 flex-1 truncate text-left">Needs you · {pending.length}</span>
        <Icon icon={ChevronUp} className="size-[1.0625rem] text-fg-muted" />
      </button>,
    );
  }

  const draft = draftFor(ask, drafts);
  const answer = answerRequest(draft);
  const isLast = index === pending.length - 1;
  const typed = draft?.kind === "text" ? draft.text : "";

  const goTo = (next: ThreadAsk | undefined) => {
    if (next === undefined) return;
    setFailedId(null);
    onOpenAskChange(next.id);
  };
  const edit = (next: AskDraft | null) => {
    setFailedId(null);
    setDrafts((current) => withDraft(current, ask.id, next));
  };

  const send = async (answers: ReadonlyArray<readonly [ThreadAskId, AnswerThreadAskRequest]>) => {
    if (sending || answers.length === 0) return;
    setSending(true);
    setFailedId(null);
    const results = await Promise.allSettled(answers.map(([id, body]) => onResolve(id, body)));
    const done = answers.flatMap(([id], at) => (results[at]?.status === "fulfilled" ? [id] : []));
    setSending(false);
    setFailedId(done.length < answers.length ? ask.id : null);
    if (done.length === 0) return;

    setResolved((current) => new Set([...current, ...done]));
    setDrafts((current) => new Map([...current].filter(([id]) => !done.includes(id))));
    if (!done.includes(ask.id)) return;
    const left = pending.filter((item) => item.id === ask.id || !done.includes(item.id));
    onOpenAskChange(askAfter(left, ask.id));
  };

  const sendCurrent = () => void (answer !== null && send([[ask.id, answer]]));
  const dismiss = () => void send([[ask.id, { action: "dismiss" }]]);
  const sendAll = () => {
    const saved = draft === null ? drafts : withDraft(drafts, ask.id, draft);
    void send(
      pending.flatMap((item) => {
        const body = answerRequest(saved.get(item.id) ?? null);
        return body === null ? [] : [[item.id, body] as const];
      }),
    );
  };
  const primary = () => {
    if (answer === null || sending) return;
    if (isLast) return sendAll();
    edit(draft);
    goTo(pending[index + 1]);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const key = dockKey(event, ask.allowFreeText && !liveComposer);
    if (key === null || sending) return;
    if (key.kind === "primary") {
      if (event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      return primary();
    }
    const count = ask.options.length;
    if (count === 0) return;
    const at = ask.options.findIndex(
      (option) => draft?.kind === "option" && option.id === draft.optionId,
    );
    const nextIndex =
      key.kind === "pick"
        ? key.index
        : at === -1
          ? key.by === 1
            ? 0
            : count - 1
          : (at + key.by + count) % count;
    const option = ask.options[nextIndex];
    if (option === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    edit({ kind: "option", optionId: option.id });
  };

  const binding: AnswerBinding | null = ask.allowFreeText
    ? {
        placeholder: ANSWER_PLACEHOLDER,
        value: typed,
        onValueChange: (text) => edit(text === "" ? null : { kind: "text", text }),
        onSubmit: primary,
      }
    : null;

  return frame(
    binding,
    <>
      <div className="flex h-[2.125rem] items-center gap-2 pr-1 pl-2.5">
        <NeedsYouDiamond size={11} />
        <span className="min-w-0 flex-1 truncate text-label font-semibold text-attention tabular-nums">
          Needs you
          {pending.length > 1 && ` · ${index + 1} of ${pending.length}`}
        </span>
        {pending.length > 1 && (
          <>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous"
              disabled={index === 0}
              onClick={() => goTo(pending[index - 1])}
            >
              <Icon icon={ChevronLeft} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next"
              disabled={isLast}
              onClick={() => goTo(pending[index + 1])}
            >
              <Icon icon={ChevronRight} />
            </Button>
          </>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Collapse"
          onClick={() => onOpenAskChange(null)}
          className="text-fg-muted"
        >
          <Icon icon={ChevronDown} />
        </Button>
      </div>
      <p aria-live="polite" className="sr-only">
        {ask.title}
      </p>
      <NeedsYouQuestion
        key={ask.id}
        ask={ask}
        selectedOptionId={draft?.kind === "option" ? draft.optionId : null}
        disabled={sending}
        onSelect={(optionId) => edit({ kind: "option", optionId })}
      />
      <div className="flex flex-wrap items-center gap-1.5 pt-2.5 pr-1 pb-2.5 pl-0.5">
        <Button
          variant="ghost"
          size="dialog"
          disabled={sending}
          onClick={dismiss}
          className="px-2.5 text-label"
        >
          Dismiss
        </Button>
        <div className="min-w-0 flex-1 truncate text-right text-label text-danger">
          {failedId === ask.id && <span role="alert">Couldn't send. Try again.</span>}
        </div>
        {pending.length > 1 && (
          <Button
            size="dialog"
            disabled={sending || answer === null}
            onClick={sendCurrent}
            className="text-label"
          >
            Send this one now
          </Button>
        )}
        <Button
          variant="primary"
          size="dialog"
          disabled={sending || answer === null}
          onClick={primary}
          className="text-label font-semibold"
        >
          {isLast ? (pending.length > 1 ? "Send answers" : "Send answer") : "Save & next"}
          {!isLast && <Icon icon={CornerDownLeft} className="size-3.5" />}
        </Button>
      </div>
    </>,
    onKeyDown,
  );
}
