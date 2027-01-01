import {
  CornerDownRight as SteerIcon,
  EditOne as EditIcon,
  List as QueueIcon,
  Plus as PlusIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { KeyboardEvent, ReactNode } from "react";
import { DockShell } from "@/components/captains/primitives";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { cn } from "@/lib/utils";
import { ComposerPrompt, SendButton } from "./ComposerParts.tsx";

export type SubmitMode = "send" | "steer" | "queue" | "interrupt";

export interface WaitingMessage {
  readonly id: string;
  readonly mode: "steer" | "queue";
  readonly text: string;
}

const WAITING_LOOK: Record<
  WaitingMessage["mode"],
  { readonly icon: UiIcon; readonly label: string }
> = {
  steer: { icon: SteerIcon, label: "Steer" },
  queue: { icon: QueueIcon, label: "Queue" },
};

const ENTER = "↵";

const onMac = (): boolean =>
  typeof navigator !== "undefined" && /Macintosh|Mac OS X/i.test(navigator.userAgent);

type EnterPress = Pick<KeyboardEvent, "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey">;

/** Null leaves the key to the field, so Shift+Enter still adds a line. */
export const submitModeFor = (
  press: EnterPress,
  context: { readonly isMac: boolean; readonly working: boolean },
): SubmitMode | null => {
  if (press.key !== "Enter" || press.shiftKey) return null;
  if (!context.working) return press.altKey ? null : "send";
  if (press.altKey) return "queue";
  return (context.isMac ? press.metaKey : press.ctrlKey) ? "interrupt" : "steer";
};

function WaitingRow({
  message,
  busy,
  onSendNow,
  onEdit,
  onRemove,
}: {
  readonly message: WaitingMessage;
  readonly busy: boolean;
  readonly onSendNow: () => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const look = WAITING_LOOK[message.mode];
  const iconButton = "size-6.5 text-fg-muted";
  return (
    <li className="flex h-8.5 items-center gap-[0.5625rem] pr-1 pl-2.5 text-button">
      <Icon icon={look.icon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="shrink-0 font-semibold text-fg">{look.label}</span>
      <span title={message.text} className="min-w-0 flex-1 truncate text-fg-secondary">
        {message.text}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="px-2 text-button font-medium"
        disabled={busy}
        onClick={onSendNow}
      >
        Send now
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Edit"
        className={iconButton}
        disabled={busy}
        onClick={onEdit}
      >
        <Icon icon={EditIcon} className="size-[0.9375rem]" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Remove"
        className={iconButton}
        disabled={busy}
        onClick={onRemove}
      >
        <Icon icon={XIcon} className="size-[0.9375rem]" />
      </Button>
    </li>
  );
}

export function WaitingMessages({
  waiting,
  busyId = null,
  onSendNow,
  onEdit,
  onRemove,
}: {
  readonly waiting: ReadonlyArray<WaitingMessage>;
  /** The message a request is running for. */
  readonly busyId?: string | null;
  readonly onSendNow: (message: WaitingMessage) => void;
  readonly onEdit: (message: WaitingMessage) => void;
  readonly onRemove: (message: WaitingMessage) => void;
}) {
  if (waiting.length === 0) return null;
  return (
    <ul aria-label="Waiting" className="max-h-[10.625rem] scrollbar-none overflow-y-auto pb-1.5">
      {waiting.map((message) => (
        <WaitingRow
          key={message.id}
          message={message}
          busy={message.id === busyId}
          onSendNow={() => onSendNow(message)}
          onEdit={() => onEdit(message)}
          onRemove={() => onRemove(message)}
        />
      ))}
    </ul>
  );
}

function ShortcutHint({ keys, className }: { readonly keys: string; readonly className: string }) {
  return (
    <span aria-hidden className={cn("text-meta leading-none font-normal", className)}>
      {keys}
    </span>
  );
}

function SteerControls({
  isMac,
  onSubmit,
}: {
  readonly isMac: boolean;
  readonly onSubmit: (mode: SubmitMode) => void;
}) {
  const primaryKey = isMac ? "Meta" : "Control";
  return (
    <>
      <Button
        variant="ghost"
        className="px-2 font-medium"
        aria-keyshortcuts={`${primaryKey}+Enter`}
        onClick={() => onSubmit("interrupt")}
      >
        Interrupt
        <ShortcutHint keys={formatShortcut(isMac, ["mod"], ENTER)} className="text-fg-faint" />
      </Button>
      <Button
        variant="ghost"
        className="px-2 font-medium"
        aria-keyshortcuts="Alt+Enter"
        onClick={() => onSubmit("queue")}
      >
        Queue
        <ShortcutHint keys={formatShortcut(isMac, ["alt"], ENTER)} className="text-fg-faint" />
      </Button>
      <Button
        variant="primary"
        className="ml-0.5 px-2.5 font-semibold"
        aria-keyshortcuts="Enter"
        onClick={() => onSubmit("steer")}
      >
        Steer
        <ShortcutHint keys={ENTER} className="text-on-primary/78" />
      </Button>
    </>
  );
}

export interface SteeringDockProps {
  readonly captainName: string;
  readonly working: boolean;
  readonly waiting: ReadonlyArray<WaitingMessage>;
  readonly draft: string;
  readonly onDraftChange: (draft: string) => void;
  readonly onSubmit: (mode: SubmitMode, text: string) => void;
  readonly onSendNow: (message: WaitingMessage) => void;
  readonly onEdit: (message: WaitingMessage) => void;
  readonly onRemove: (message: WaitingMessage) => void;
  readonly onAttach: () => void;
  readonly machineControl?: ReactNode;
  /** Gives way to the steering buttons while the Captain works and there is text to send. */
  readonly modelControl?: ReactNode;
  readonly isMac?: boolean;
  readonly className?: string;
}

export function SteeringDock({
  captainName,
  working,
  waiting,
  draft,
  onDraftChange,
  onSubmit,
  onSendNow,
  onEdit,
  onRemove,
  onAttach,
  machineControl,
  modelControl,
  isMac = onMac(),
  className,
}: SteeringDockProps) {
  const text = draft.trim();
  const ready = text !== "";
  const submit = (mode: SubmitMode) => {
    if (ready) onSubmit(mode, text);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const mode = submitModeFor(event, { isMac, working });
    if (mode === null) return;
    event.preventDefault();
    submit(mode);
  };

  const composer = (
    <div className="flex flex-col gap-3 px-2 pt-3 pb-2">
      <ComposerPrompt
        value={draft}
        label={`Message ${captainName}`}
        onChange={onDraftChange}
        onKeyDown={onKeyDown}
      />
      <div className="flex h-7 min-w-0 items-center gap-0.5">
        <Button variant="ghost" size="icon" aria-label="Attach" onClick={onAttach}>
          <Icon icon={PlusIcon} className="size-4.5" />
        </Button>
        {machineControl}
        <div className="flex-1" />
        {working && ready ? (
          <SteerControls isMac={isMac} onSubmit={submit} />
        ) : (
          <>
            {modelControl}
            <SendButton ready={ready} onSend={() => submit(working ? "steer" : "send")} />
          </>
        )}
      </div>
    </div>
  );

  return (
    <DockShell
      label={`Message ${captainName}`}
      composer={composer}
      className={cn("mx-3 mb-3 shrink-0", className)}
    >
      <WaitingMessages
        waiting={waiting}
        onSendNow={onSendNow}
        onEdit={onEdit}
        onRemove={onRemove}
      />
    </DockShell>
  );
}
