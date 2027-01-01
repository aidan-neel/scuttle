import { type KeyboardEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";

/** A short note to the agent. Enter sends it, and Escape puts it away. */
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
    <div className="flex flex-col gap-1 rounded-control bg-fg/3 p-1.5 shadow-[inset_0_0_0_0.5px_var(--color-edge-strong)] focus-within:bg-fg/4">
      <textarea
        autoFocus
        rows={1}
        value={text}
        aria-label={label}
        placeholder={label}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-32 min-h-6 w-full resize-none bg-transparent px-1.5 pt-1 text-label text-fg outline-none placeholder:text-fg-faint"
      />
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="secondary" size="sm" disabled={!ready} onClick={() => onSend(text)}>
          Send
        </Button>
      </div>
    </div>
  );
}
