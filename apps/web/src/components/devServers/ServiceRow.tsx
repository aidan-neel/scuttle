import { Check as CheckIcon, Copy as CopyIcon } from "@mynaui/icons-react";
import { type ReactNode, useEffect, useState } from "react";
import { openExternalLinkClick } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { displayUrl } from "./devServerState.ts";

export interface ServiceStatus {
  readonly tone: "live" | "pending" | "failed" | "idle";
  readonly label: string;
}

interface ServiceRowProps {
  readonly status: ServiceStatus;
  readonly name: string;
  readonly nameTitle?: string;
  /** Second line: where it answers, or why it doesn't. */
  readonly detail: ReactNode;
  readonly actions: ReactNode;
  readonly failure: string | null;
  readonly actionError: string | null;
  readonly children?: ReactNode;
}

/** One running thing: its state, its name over its address, and its actions on the right. */
export function ServiceRow({
  status,
  name,
  nameTitle,
  detail,
  actions,
  failure,
  actionError,
  children,
}: ServiceRowProps) {
  return (
    <HeightReveal as="li">
      <div className="py-1.5 pr-0.5 pl-2">
        <div className="flex items-center gap-2">
          <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2">
            <StatusDot status={status} />
            <span className="truncate text-label text-fg" title={nameTitle}>
              {name}
            </span>
            <span className="col-start-2 flex min-w-0 items-baseline gap-2 text-meta text-fg-muted">
              {detail}
            </span>
          </div>
          <div className="flex shrink-0 items-center">{actions}</div>
        </div>
        {failure !== null && <p className={PROBLEM_CLASS}>{failure}</p>}
        {actionError !== null && (
          <p role="alert" className={PROBLEM_CLASS}>
            {actionError}
          </p>
        )}
        {children}
      </div>
    </HeightReveal>
  );
}

const PROBLEM_CLASS = "mt-1 pr-1.5 pl-5 text-meta break-words text-danger";

const DOT_TONE: Record<Exclude<ServiceStatus["tone"], "pending">, string> = {
  live: "bg-success",
  failed: "bg-danger",
  idle: "bg-fg-faint",
};

function StatusDot({ status }: { readonly status: ServiceStatus }) {
  if (status.tone === "pending") {
    return <DotSpinner variant="loading" label={status.label} className="size-3 text-fg-muted" />;
  }

  return (
    <span role="img" aria-label={status.label} className="grid size-3 shrink-0 place-items-center">
      <span className={cn("size-1.5 rounded-full", DOT_TONE[status.tone])} />
    </span>
  );
}

export function ServiceLink({ url }: { readonly url: string }) {
  return (
    <a
      href={url}
      tabIndex={0}
      title={url}
      target="_blank"
      rel="noreferrer"
      onClick={openExternalLinkClick}
      className="min-w-0 truncate rounded-chip font-mono text-meta text-fg-muted tabular-nums outline-none hover:text-fg hover:underline focus-visible:shadow-focus"
    >
      {displayUrl(url)}
    </a>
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
      type="button"
      tabIndex={0}
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={pressed === true ? "bg-(--wash) text-fg" : "text-fg-muted"}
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
