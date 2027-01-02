import { Plus as PlusIcon } from "@mynaui/icons-react";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { SheetFrame, WorkingDots } from "@/components/captains/primitives";
import { ComposerPrompt, SendButton } from "@/components/captains/steering/ComposerParts.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { PaneFailed, type PaneLoad, PaneLoading } from "./PaneNotice.tsx";

export interface SideChatMessage {
  readonly id: string;
  readonly author: "you" | "captain";
  readonly text: string;
}

export interface SideChatProps {
  readonly captainName: string;
  readonly quote: string | null;
  readonly messages: PaneLoad<ReadonlyArray<SideChatMessage>>;
  readonly working: boolean;
  readonly draft: string;
  readonly onDraftChange: (draft: string) => void;
  readonly onSend: (text: string) => void;
  /** Gets the trimmed draft, which is empty when the chat itself should go to the Captain. */
  readonly onSendToCaptain: (text: string) => void;
  /** Shows the attach button. */
  readonly onAttach?: () => void;
  readonly error?: string | null;
  readonly modelControl?: ReactNode;
}

const INLINE_CODE = /(`[^`\n]+`)/;

const withInlineCode = (text: string): ReadonlyArray<ReactNode> =>
  text.split(INLINE_CODE).map((part, index) =>
    INLINE_CODE.test(part) ? (
      <code
        key={index}
        className="type-mono-inline rounded-key bg-(--wash-strong) px-[0.3125rem] py-0.5"
      >
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );

function SideChatBubble({
  message,
  arriving,
}: {
  readonly message: SideChatMessage;
  readonly arriving: boolean;
}) {
  const mine = message.author === "you";
  return (
    <div
      className={cn(
        "w-fit rounded-bubble px-[0.8125rem] pt-2 pb-[0.5625rem] text-body wrap-anywhere whitespace-pre-wrap",
        mine
          ? "max-w-[min(23.75rem,85%)] self-end rounded-br-bubble-tail bg-primary text-on-primary"
          : "max-w-[min(27.5rem,90%)] rounded-bl-bubble-tail bg-bubble text-fg",
        arriving && "animate-bubble-in motion-reduce:animate-none",
      )}
    >
      <span className="sr-only">{mine ? "You: " : "Captain: "}</span>
      {withInlineCode(message.text)}
    </div>
  );
}

function SideChatStream({
  quote,
  messages,
  working,
}: {
  readonly quote: string | null;
  readonly messages: ReadonlyArray<SideChatMessage>;
  readonly working: boolean;
}) {
  const [settled] = useState(() => new Set(messages.map((message) => message.id)));
  const streamRef = useRef<HTMLDivElement>(null);
  const lastId = messages.at(-1)?.id;

  useLayoutEffect(() => {
    const stream = streamRef.current;
    if (stream !== null) stream.scrollTop = stream.scrollHeight;
  }, [lastId, working]);

  return (
    <div
      ref={streamRef}
      role="log"
      aria-label="Side chat"
      tabIndex={0}
      className="scrollbar-none flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pt-2.5 pb-4 outline-none focus-visible:shadow-focus [&>*]:shrink-0"
    >
      {quote !== null && (
        <blockquote className="flex gap-2.5 text-button text-fg-muted">
          <span aria-hidden className="w-0.5 shrink-0 rounded-full bg-edge-strong" />
          <span className="line-clamp-4 min-w-0 wrap-anywhere">{quote}</span>
        </blockquote>
      )}
      {messages.map((message) => (
        <SideChatBubble key={message.id} message={message} arriving={!settled.has(message.id)} />
      ))}
      {working && (
        <div className="flex h-5 items-center pl-0.5">
          <WorkingDots label="Working" />
        </div>
      )}
    </div>
  );
}

function SideChatComposer({
  captainName,
  messages,
  draft,
  onDraftChange,
  onSend,
  onSendToCaptain,
  onAttach,
  modelControl,
}: Omit<SideChatProps, "quote" | "working" | "error">) {
  const text = draft.trim();
  const canSend = text !== "" && messages.kind === "ready";
  const canHandOver = canSend || (messages.kind === "ready" && messages.value.length > 0);
  const send = () => {
    if (canSend) onSend(text);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    <div className="m-3 mt-0 flex shrink-0 flex-col gap-2.5 rounded-composer bg-composer shadow-raised px-2 pt-3 pb-2">
      <ComposerPrompt
        value={draft}
        label="Ask on the side"
        onChange={onDraftChange}
        onKeyDown={onKeyDown}
      />
      <div className="flex h-7 min-w-0 items-center gap-0.5">
        {onAttach !== undefined && (
          <Button variant="ghost" size="icon" aria-label="Attach" onClick={onAttach}>
            <Icon icon={PlusIcon} className="size-4.5" />
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={!canHandOver}
          onClick={() => onSendToCaptain(text)}
          morphWidth={false}
          className="min-w-0 shrink px-2 font-medium"
        >
          <span className="truncate leading-4.5">Send to {captainName}</span>
        </Button>
        <div className="flex-1" />
        {modelControl}
        <SendButton ready={canSend} onSend={send} />
      </div>
    </div>
  );
}

/** The chat without a frame, for a tab that already sits in a sheet. */
export function SideChatView({ quote, working, error = null, ...props }: SideChatProps) {
  const { messages } = props;
  return (
    <>
      {messages.kind === "loading" && <PaneLoading className="flex-1" />}
      {messages.kind === "failed" && <PaneFailed onRetry={messages.onRetry} className="flex-1" />}
      {messages.kind === "ready" && (
        <SideChatStream quote={quote} messages={messages.value} working={working} />
      )}
      {error !== null && (
        <p role="alert" className="px-5 pb-2 text-label text-danger">
          {error}
        </p>
      )}
      <SideChatComposer {...props} />
    </>
  );
}

export function SideChatPane({
  header,
  className,
  ...props
}: SideChatProps & { readonly header?: ReactNode; readonly className?: string }) {
  return (
    <SheetFrame aria-label="Side chat" className={className}>
      {header}
      <SideChatView {...props} />
    </SheetFrame>
  );
}
