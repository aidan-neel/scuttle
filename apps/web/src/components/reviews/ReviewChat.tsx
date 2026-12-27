import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import type { ReviewMessage } from "@scuttle/contracts";
import { useLayoutEffect, useRef } from "react";
import { SendArrowIcon } from "@/components/home/SendArrowIcon.tsx";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import type { ReviewChatControl } from "./useReviewChat.ts";

function UserBubble({ children }: { readonly children: string }) {
  return (
    <p className="ml-auto max-w-[85%] rounded-canvas bg-bubble px-3.5 py-2 text-body wrap-anywhere whitespace-pre-wrap text-fg">
      {children}
    </p>
  );
}

function ChatComposer({ chat }: { readonly chat: ReviewChatControl }) {
  const canSend = chat.draft.trim().length > 0 && chat.sending === null;

  return (
    <form
      className="rounded-[1.125rem] bg-composer p-2"
      onSubmit={(event) => {
        event.preventDefault();
        void chat.send();
      }}
    >
      <textarea
        rows={1}
        autoFocus
        aria-label="Message"
        placeholder={
          chat.rerun ? "What should the new pass focus on?" : "Ask about a finding or the diff"
        }
        value={chat.draft}
        onChange={(event) => chat.setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void chat.send();
        }}
        className="block field-sizing-content max-h-40 min-h-10 w-full resize-none bg-transparent px-2 pt-1.5 pb-2 text-[0.9375rem] leading-6 text-fg outline-none placeholder:text-fg-faint"
      />
      <div className="flex items-center justify-between">
        <Tooltip content="Review the changes again with this message as the focus">
          <button
            type="button"
            tabIndex={0}
            aria-pressed={chat.rerun}
            onClick={() => chat.setRerun(!chat.rerun)}
            className={cn(
              "flex h-8 cursor-pointer items-center gap-1.5 rounded-[0.625rem] px-2.5 text-label outline-none transition-colors duration-(--dur-hover) focus-visible:shadow-focus",
              chat.rerun
                ? "bg-input/14 text-input hover:bg-input/20"
                : "text-fg-muted hover:bg-(--wash) hover:text-fg",
            )}
          >
            <Icon icon={RefreshIcon} className="size-4" />
            Rerun review
          </button>
        </Tooltip>
        <button
          type="submit"
          tabIndex={0}
          aria-label={chat.rerun ? "Send and rerun" : "Send message"}
          disabled={!canSend}
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full outline-none transition-colors focus-visible:shadow-focus",
            canSend
              ? "cursor-pointer bg-primary text-on-primary hover:opacity-90"
              : "cursor-default bg-fg/8 text-fg-faint",
          )}
        >
          <SendArrowIcon />
        </button>
      </div>
    </form>
  );
}

export function ReviewChat({
  messages,
  chat,
}: {
  readonly messages: ReadonlyArray<ReviewMessage>;
  readonly chat: ReviewChatControl;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  // The refetch can bring the sent message back before the reply does.
  const echoed = messages.at(-1)?.role === "user" && messages.at(-1)?.content === chat.sending;

  useLayoutEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, chat.sending]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        role="log"
        aria-label="Review chat"
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto"
      >
        <div className="flex min-h-full w-full max-w-[52rem] flex-col gap-5 px-6 pt-3 pb-4">
          {messages.length === 0 && chat.sending === null && (
            <p className="m-auto text-body text-fg-muted">No messages yet</p>
          )}
          {messages.map((message) =>
            message.role === "user" ? (
              <UserBubble key={message.id}>{message.content}</UserBubble>
            ) : (
              <div key={message.id} className="text-body">
                <MarkdownView content={message.content} />
              </div>
            ),
          )}
          {chat.sending !== null && (
            <>
              {!echoed && <UserBubble>{chat.sending}</UserBubble>}
              <Shimmer active className="self-start text-body text-fg-muted">
                Thinking
              </Shimmer>
            </>
          )}
          <div ref={endRef} />
        </div>
      </div>
      <div className="w-full max-w-[52rem] shrink-0 px-6 pb-5">
        {chat.error !== null && (
          <p role="alert" className="px-1 pb-2 text-label text-danger">
            {chat.error}
          </p>
        )}
        <ChatComposer chat={chat} />
      </div>
    </div>
  );
}
