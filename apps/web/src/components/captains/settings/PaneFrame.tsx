import { X as XIcon } from "@mynaui/icons-react";
import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export function PaneHeader({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-2.5 pr-2.5 pl-4.5">
      <h2 className="shrink-0 text-title font-semibold text-fg">{title}</h2>
      {children ?? <span className="flex-1" />}
      <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
        <Icon icon={XIcon} />
      </Button>
    </header>
  );
}

export function PaneFrame({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <>
      <PaneHeader title={title} onClose={onClose} />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4.5 pt-1 pb-6">
        <div className="mx-auto flex max-w-160 flex-col gap-6">{children}</div>
      </div>
    </>
  );
}

export function SettingsGroup({
  title,
  detail,
  action,
  children,
}: {
  readonly title?: string;
  readonly detail?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      {...(title === undefined ? {} : { "aria-labelledby": id })}
      className="flex flex-col gap-1.5"
    >
      {title !== undefined && (
        <div className="flex h-7 items-center gap-2 pr-1 pl-3.5">
          <h3 id={id} className="text-label font-medium text-fg-muted">
            {title}
          </h3>
          <span className="flex-1 text-label text-fg-faint tabular-nums">{detail}</span>
          {action}
        </div>
      )}
      <div className="flex flex-col rounded-card bg-panel py-1">{children}</div>
    </section>
  );
}

export function SettingRow({
  label,
  leading,
  detail,
  align = "center",
  children,
}: {
  readonly label: string;
  readonly leading?: ReactNode;
  readonly detail?: string | null | undefined;
  readonly align?: "center" | "start";
  readonly children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-11 gap-2.5 px-3.5 py-1.5",
        align === "center" ? "items-center" : "items-start",
      )}
    >
      {leading}
      <div
        className={cn(
          "flex min-w-24 flex-1 items-baseline gap-2",
          align === "start" && "min-h-8 items-center",
        )}
      >
        <span className="truncate text-label text-fg">{label}</span>
        {detail && <span className="min-w-0 truncate text-meta text-fg-muted">{detail}</span>}
      </div>
      {children}
    </div>
  );
}

export function EmptyRow({ children }: { readonly children: string }) {
  return <p className="flex h-11 items-center px-3.5 text-label text-fg-muted">{children}</p>;
}
