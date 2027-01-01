import { describeApiError } from "@scuttle/client-runtime";
import type { InteractionMode, PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { type FocusEvent, type KeyboardEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { useOptionalWorkspaceSelector } from "@/lib/workspace.tsx";
import { useApprovalFocusReturn } from "./approvalFocus.ts";
import {
  type ApprovalAction,
  approvalActions,
  approvalKeyChoice,
  ENTER_ARM_MS,
} from "./approvalOptions.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { checkpointPlan, isPlanApproval, PlanApprovalBody } from "./PlanApprovalBody.tsx";

const approvalTitle = (approval: PendingApproval) =>
  isPlanApproval(approval) ? "Approve plan" : approval.title;

/** What a screen reader hears on focus: who asks, when it isn't the thread's own agent, and what. */
export const permissionLabel = (approval: PendingApproval, asker: string | null) =>
  asker === null
    ? `Input needed: ${approvalTitle(approval)}`
    : `${asker} needs approval: ${approvalTitle(approval)}`;

const BUTTON_VARIANT = { approve: "keycap", broader: "secondary", deny: "ghost" } as const;

const KEY_GLYPH = { Enter: "↵", Escape: "Esc" } as const;

/** Elements that answer Enter themselves, so the card leaves it to them. */
const ANSWERS_ENTER = "button, a, input, select, textarea, [contenteditable]";

const KEYCAP = "rounded-chip bg-(--wash) px-1.5 font-mono text-[0.6875rem] leading-4 text-fg-muted";

/**
 * The card's keys, in the free end of the action row. It shows only while keyboard focus is in
 * the card, where the keys work, and only on a card wide enough that it never wraps, so the row
 * keeps its height as focus comes and goes.
 */
function KeyLegend({ actions }: { readonly actions: ReadonlyArray<ApprovalAction> }) {
  const keyed = actions.flatMap(({ option, key }) => (key === null ? [] : [{ option, key }]));
  if (keyed.length === 0) return null;

  return (
    <p
      aria-hidden
      className="ml-auto hidden items-center gap-1.5 text-meta whitespace-nowrap text-fg-faint opacity-0 transition-opacity duration-150 group-focus-visible/approval:opacity-100 group-has-focus-visible/approval:opacity-100 @xl/approval:flex"
    >
      {keyed.map(({ option, key }, index) => (
        <span key={option.id} className="flex items-center gap-1.5">
          {index > 0 && <span className="text-fg-faint/60">·</span>}
          <kbd className={KEYCAP}>{KEY_GLYPH[key]}</kbd>
          {option.label}
        </span>
      ))}
    </p>
  );
}

interface PermissionBodyProps {
  readonly approval: PendingApproval;
  readonly label: string;
  /** Marks the card for the scroll pill, which tracks the transcript's own cards only. */
  readonly tracked: boolean;
  readonly returnFocusId: string;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
}

/** A plan asked for in Plan Mode can be edited before it starts. The rest are plain requests. */
export function PermissionBody(props: PermissionBodyProps) {
  const { threadId } = props.approval;
  const interactionMode = useOptionalWorkspaceSelector<InteractionMode>(
    (state) => state.threads.find((thread) => thread.id === threadId)?.interactionMode ?? "default",
    "default",
  );
  const plan = checkpointPlan(props.approval, interactionMode);
  return plan === null ? <RequestBody {...props} /> : <PlanApprovalBody {...props} plan={plan} />;
}

/**
 * One permission request: what is asked, the exact command when there is one, and the provider's
 * options in one row. With focus anywhere in the card, Enter picks the narrowest approval unless
 * a button has focus, and Escape picks the first refusal.
 */
function RequestBody({ approval, label, tracked, returnFocusId, onRespond }: PermissionBodyProps) {
  const { cardRef, respond } = useApprovalFocusReturn(returnFocusId, onRespond);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = approvalTitle(approval);
  const actions = approvalActions(approval.options);
  const armedAt = useRef(0);

  const pick = (optionId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void respond({ optionId })
      .catch((cause: unknown) => setError(describeApiError(cause, "Could not send your answer.")))
      .finally(() => setBusy(false));
  };

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    armedAt.current = event.timeStamp + ENTER_ARM_MS;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    const optionId = approvalKeyChoice(actions, {
      key: event.key,
      justFocused: event.timeStamp < armedAt.current,
      onControl: target?.closest(ANSWERS_ENTER) != null,
      modified: event.metaKey || event.ctrlKey || event.altKey || event.shiftKey,
      composing: event.nativeEvent.isComposing,
      repeat: event.repeat,
    });
    if (optionId === null) return;
    event.preventDefault();
    pick(optionId);
  };

  return (
    <div
      ref={cardRef}
      data-approval-id={tracked ? approval.id : undefined}
      data-permission-card=""
      role="group"
      aria-label={label}
      tabIndex={-1}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      className="group/approval @container/approval min-w-0 space-y-2.5 rounded-control outline-none focus-visible:shadow-focus"
    >
      <p className="text-title font-medium break-words text-fg">{title}</p>
      {approval.description &&
        (isPlanApproval(approval) ? (
          <MarkdownView content={approval.description} />
        ) : (
          <p className="whitespace-pre-line text-label break-words text-fg-secondary">
            {approval.description}
          </p>
        ))}
      {approval.command && (
        <pre
          tabIndex={0}
          aria-label="Command"
          className="max-h-40 overflow-auto rounded-card bg-chrome px-3.5 py-2.5 font-mono text-[0.8125rem] leading-5 whitespace-pre-wrap text-fg outline-none [overflow-wrap:anywhere] focus-visible:shadow-focus"
        >
          {approval.command}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {actions.map((action) => (
          <Button
            key={action.option.id}
            variant={BUTTON_VARIANT[action.role]}
            size="md"
            disabled={busy}
            aria-keyshortcuts={action.key ?? undefined}
            onClick={() => pick(action.option.id)}
          >
            {action.option.label}
          </Button>
        ))}
        <KeyLegend actions={actions} />
      </div>
      {error !== null && (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
