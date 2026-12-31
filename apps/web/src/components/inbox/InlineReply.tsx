import { ArrowUp as ArrowUpIcon } from "@mynaui/icons-react";
import { type KeyboardEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";

/** One line to the agent, sent with Enter. Escape gives the row its keys back. */
export function InlineReply({
  label,
  busy,
  onSend,
  onCancel,
}: {
  readonly label: string;
  readonly busy: boolean;
  readonly onSend: (text: string) => void;
  readonly onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const ready = text.trim().length > 0 && !busy;

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (ready) onSend(text);
    }
  };

  return (
    <div className="mt-2 flex items-end gap-1.5 rounded-control bg-fg/6 py-1 pr-1 pl-2.5 focus-within:bg-fg/8">
      <textarea
        autoFocus
        rows={1}
        value={text}
        aria-label={label}
        placeholder={label}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-32 min-h-6 min-w-0 flex-1 resize-none bg-transparent py-[0.1875rem] text-label text-fg outline-none placeholder:text-fg-faint"
      />
      <Button
        variant="keycap"
        size="icon-sm"
        aria-label="Send"
        disabled={!ready}
        onClick={() => onSend(text)}
      >
        <Icon icon={ArrowUpIcon} />
      </Button>
    </div>
  );
}
