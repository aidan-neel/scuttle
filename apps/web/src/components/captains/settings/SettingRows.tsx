import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

const LINE =
  "relative before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-dialog-line";

export function SettingsGroup({
  title,
  detail,
  action,
  children,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col not-first:mt-2">
      <div className="flex h-10 shrink-0 items-center gap-2">
        <h3 id={id} className="text-label font-medium text-fg">
          {title}
        </h3>
        <span className="flex-1 text-label text-fg-faint tabular-nums">{detail}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One thing in a list, such as an automation or a model, with its control at the end. */
export function ItemRow({
  label,
  leading,
  detail,
  children,
}: {
  readonly label: string;
  readonly leading?: ReactNode;
  readonly detail?: string | null;
  readonly children: ReactNode;
}) {
  return (
    <div className={cn(LINE, "flex h-11 shrink-0 items-center gap-2.5")}>
      {leading}
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span title={label} className="truncate text-label text-fg">
          {label}
        </span>
        {detail && (
          <span className="max-w-3/5 shrink-0 truncate text-meta text-fg-muted">{detail}</span>
        )}
      </div>
      {children}
    </div>
  );
}

export function EmptyRow({ children }: { readonly children: string }) {
  return (
    <p className={cn(LINE, "flex h-11 shrink-0 items-center text-label text-fg-muted")}>
      {children}
    </p>
  );
}

export function SettingField({
  label,
  value,
  onChange,
  invalid,
  placeholder,
  prefix,
  numeric = false,
  plain = false,
  className,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly invalid: boolean;
  readonly placeholder?: string;
  readonly prefix?: string;
  readonly numeric?: boolean;
  /** Reads as text until it is hovered or focused. */
  readonly plain?: boolean;
  readonly className?: string;
}) {
  return (
    <div className={cn("relative h-8", className)}>
      {prefix !== undefined && (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body text-fg-muted">
          {prefix}
        </span>
      )}
      <input
        type="text"
        aria-label={label}
        aria-invalid={invalid}
        value={value}
        placeholder={placeholder}
        inputMode={numeric ? "decimal" : "text"}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        className={cn(
          "size-full rounded-control text-body caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint focus-visible:shadow-focus",
          plain ? "bg-transparent px-2 text-right hover:bg-fg/5" : "bg-fg/7 px-3 hover:bg-fg/10",
          prefix !== undefined && "pl-6.5",
          numeric && "tabular-nums",
          invalid ? "text-danger" : "text-fg",
        )}
      />
    </div>
  );
}
