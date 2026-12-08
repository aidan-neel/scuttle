import { Check as CheckIcon, Copy as CopyIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export type StatusTone = "live" | "pending" | "failed" | "idle";

const DOT_TONE: Record<Exclude<StatusTone, "pending">, string> = {
  live: "bg-success",
  failed: "bg-danger",
  idle: "bg-fg-faint",
};

export function StatusDot({ tone, label }: { readonly tone: StatusTone; readonly label: string }) {
  if (tone === "pending") {
    return <DotSpinner variant="loading" label={label} className="size-3 text-fg-muted" />;
  }

  return (
    <span role="img" aria-label={label} className="grid size-3 shrink-0 place-items-center">
      <span className={cn("size-1.5 rounded-full", DOT_TONE[tone])} />
    </span>
  );
}

interface RowActionProps {
  readonly icon: UiIcon;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
}

export function RowAction({ icon, label, onClick, disabled = false, pressed }: RowActionProps) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(pressed === true && "bg-(--wash) text-fg")}
    >
      <Icon icon={icon} />
    </Button>
  );
}

const COPIED_MS = 1_400;

export function CopyAction({ text, label }: { readonly text: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };

  return (
    <RowAction
      icon={copied ? CheckIcon : CopyIcon}
      label={copied ? "Copied" : label}
      onClick={copy}
    />
  );
}

export const FIELD_CLASS =
  "h-7 min-w-0 rounded-control bg-fg/5 px-2 text-label text-fg outline-none placeholder:text-fg-faint focus-visible:shadow-focus";

export function usePendingAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fallback: string, action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(describeApiError(cause, fallback));
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, run };
}
