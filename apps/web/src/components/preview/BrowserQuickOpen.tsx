import { Globe as GlobeIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { isThreadId } from "@scuttle/shared/ids";
import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { FIELD_CLASS } from "./PreviewToolbar.tsx";
import { type PreviewTarget, parsePreviewTarget } from "./previewModel.ts";
import { QUICK_OPEN_PORTS } from "./sidebarModel.ts";

const INVALID_TARGET = "Enter a port like 5173 or a URL like http://localhost:3000.";

interface BrowserQuickOpenProps {
  readonly threadId: string;
  readonly autoFocus?: boolean;
  readonly onCancel?: () => void;
  readonly className?: string;
}

export function BrowserQuickOpen({
  threadId,
  autoFocus = false,
  onCancel,
  className,
}: BrowserQuickOpenProps) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const errorId = useId();

  const open = async (key: string, target: PreviewTarget) => {
    setError(null);
    setPending(key);
    try {
      const api = await getPlatformApi();
      await api.openPreviewTab({ ...target, ...(isThreadId(threadId) ? { threadId } : {}) });
    } catch (cause) {
      setError(describeApiError(cause, "The preview browser didn't start. Try again."));
    } finally {
      setPending(null);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = parsePreviewTarget(draft);
    if (target === null) {
      setError(INVALID_TARGET);
      return;
    }
    void open("draft", target);
  };

  return (
    <form onSubmit={submit} className={cn("flex flex-col gap-2", className)}>
      <div className="flex gap-1.5">
        <label
          className={cn(
            "flex h-8 min-w-0 flex-1 items-center gap-2 px-2.5 max-md:h-11",
            FIELD_CLASS,
            error === INVALID_TARGET && "shadow-[inset_0_0_0_1px_var(--color-danger)]",
          )}
        >
          <Icon icon={GlobeIcon} className="size-[0.9375rem] shrink-0 text-fg-faint" />
          <span className="sr-only">Port or URL</span>
          <input
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (error !== null) setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && onCancel !== undefined) {
                event.preventDefault();
                onCancel();
              }
            }}
            autoFocus={autoFocus}
            placeholder="Port or URL"
            aria-invalid={error === INVALID_TARGET}
            aria-describedby={error !== null ? errorId : undefined}
            spellCheck={false}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent font-mono text-label text-fg outline-none placeholder:text-fg-faint"
          />
        </label>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={pending !== null || draft.trim() === ""}
          className="max-md:h-11"
        >
          {pending === "draft" ? "Opening…" : "Open"}
        </Button>
      </div>
      <div className="flex items-center gap-1.5">
        {QUICK_OPEN_PORTS.map((port) => (
          <button
            key={port}
            type="button"
            tabIndex={0}
            disabled={pending !== null}
            onClick={() => void open(String(port), { port })}
            aria-label={`Open localhost:${port}`}
            className="h-6 cursor-pointer rounded-chip bg-(--wash) px-2 font-mono text-meta text-fg-secondary tabular-nums outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash-strong) hover:text-fg focus-visible:shadow-focus active:scale-[0.98] disabled:cursor-default disabled:opacity-40 max-md:h-11 max-md:px-3"
          >
            {pending === String(port) ? "Opening…" : `:${port}`}
          </button>
        ))}
      </div>
      {error !== null && (
        <p id={errorId} role="alert" className="text-meta text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
