import { useState } from "react";

interface DesignTextEditorProps {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly initialText: string;
  readonly onCommit: (text: string) => Promise<void>;
  readonly onCancel: () => void;
}

export function DesignTextEditor({
  left,
  top,
  width,
  initialText,
  onCommit,
  onCancel,
}: DesignTextEditorProps) {
  const [text, setText] = useState(initialText);
  const [state, setState] = useState<"editing" | "saving" | "failed">("editing");

  const commit = async () => {
    if (state === "saving") return;
    if (text === initialText) return onCancel();
    setState("saving");
    try {
      await onCommit(text);
    } catch {
      setState("failed");
    }
  };

  return (
    <div
      data-canvas-control
      className="absolute z-20 flex flex-col gap-1"
      style={{ left, top, width: Math.max(200, width) }}
    >
      <textarea
        autoFocus
        aria-label="Edit text"
        value={text}
        rows={Math.min(6, Math.max(1, text.split("\n").length))}
        disabled={state === "saving"}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void commit();
          }
        }}
        className="w-full resize-none rounded-control bg-menu px-2 py-1.5 text-label text-fg shadow-[0_0_0_1.5px_var(--color-primary),0_8px_24px_-8px_rgb(0_0_0/50%)] outline-none"
      />
      <p className="text-[0.6875rem] text-fg-muted" role={state === "failed" ? "alert" : undefined}>
        {state === "failed"
          ? "Couldn't save the text. Press Enter to retry."
          : state === "saving"
            ? "Saving…"
            : "Enter to save · Shift+Enter for a new line · Esc to cancel"}
      </p>
    </div>
  );
}
