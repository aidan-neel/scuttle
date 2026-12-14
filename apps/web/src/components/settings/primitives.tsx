import { Search as SearchIcon } from "@mynaui/icons-react";
import type { ProviderSnapshot } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerProps } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { cn } from "@/lib/utils";
import { AnchoredGroup } from "./AnchoredGroup.tsx";

export const SETTINGS_STACK = "flex flex-col gap-8";

export function SettingsHeader({
  title,
  description,
  action,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-1.5">
      <div className="flex min-h-7 items-center justify-between gap-4">
        <h1 className="font-display text-[1.375rem] leading-7 font-medium tracking-tight text-fg">
          {title}
        </h1>
        {action}
      </div>
      {description !== undefined && (
        <p className="max-w-[42rem] text-body text-pretty text-fg-muted">{description}</p>
      )}
    </header>
  );
}

export function SettingsGroupHeading({
  title,
  description,
  action,
}: {
  readonly title?: string | undefined;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex min-h-6 items-end justify-between gap-3 px-0.5">
      <div className="min-w-0">
        {title !== undefined && (
          <h2 className="text-label font-medium text-fg-secondary">{title}</h2>
        )}
        {description !== undefined && (
          <p className="mt-0.5 text-label text-pretty text-fg-muted">{description}</p>
        )}
      </div>
      {action !== undefined && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function SettingsGroup({
  title,
  description,
  action,
  anchor,
  children,
  className,
}: {
  readonly title?: string;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
  readonly anchor?: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const body = (
    <>
      {(title !== undefined || action !== undefined) && (
        <SettingsGroupHeading title={title} description={description} action={action} />
      )}
      <div
        className={cn(
          "divide-y divide-line overflow-hidden rounded-card bg-panel shadow-raised",
          className,
        )}
      >
        {children}
      </div>
    </>
  );

  return anchor === undefined ? (
    <section className="flex flex-col gap-2.5">{body}</section>
  ) : (
    <AnchoredGroup anchor={anchor} className="flex flex-col gap-2.5">
      {body}
    </AnchoredGroup>
  );
}

export function SettingsRow({
  title,
  description,
  control,
}: {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly control?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-body text-fg">{title}</div>
        {description !== undefined && (
          <div className="mt-0.5 text-label text-fg-muted">{description}</div>
        )}
      </div>
      {control !== undefined && <div className="shrink-0">{control}</div>}
    </div>
  );
}

export function SwitchRow({
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly checked: boolean;
  readonly disabled?: boolean | undefined;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <SettingsRow
      title={title}
      description={description}
      control={
        <Switch
          checked={checked}
          disabled={disabled}
          aria-label={title}
          onCheckedChange={onCheckedChange}
        />
      }
    />
  );
}

export function PickerRow<Value extends string>({
  title,
  description,
  ...picker
}: Omit<PickerProps<Value>, "label"> & {
  readonly title: string;
  readonly description?: ReactNode;
}) {
  return (
    <SettingsRow
      title={title}
      description={description}
      control={<Picker label={title} {...picker} />}
    />
  );
}

export function TextField({
  value,
  onChange,
  placeholder,
  label,
  onEnter,
  mono = true,
  className,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly label: string;
  readonly onEnter?: (() => void) | undefined;
  readonly mono?: boolean;
  readonly className?: string;
}) {
  return (
    <input
      type="text"
      value={value}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || onEnter === undefined) return;
        event.preventDefault();
        onEnter();
      }}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      className={cn(
        "h-8 w-full rounded-control bg-chrome px-2.5 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus sm:w-60",
        mono && "font-mono",
        className,
      )}
    />
  );
}

export function SearchField({
  value,
  onChange,
  placeholder,
  onEnter,
  className,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
  readonly onEnter?: () => void;
  readonly className?: string;
}) {
  return (
    <label
      className={cn(
        "flex h-8.5 items-center gap-2 rounded-row bg-fg/[0.05] px-2.5 shadow-[inset_0_0_0_1px_var(--color-edge)] transition-shadow duration-(--dur-hover) focus-within:shadow-[inset_0_0_0_1px_var(--color-edge-strong)]",
        className,
      )}
    >
      <Icon icon={SearchIcon} className="size-[0.9375rem] shrink-0 text-fg-faint" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value.length > 0) {
            event.preventDefault();
            onChange("");
          } else if (event.key === "Enter" && onEnter !== undefined) {
            event.preventDefault();
            onEnter();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        spellCheck={false}
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  );
}

export function StatusDot({
  status,
  className,
}: {
  readonly status: ProviderSnapshot["status"];
  readonly className?: string;
}) {
  return <span className={cn("shrink-0 rounded-full", STATUS_DOT[status], className)} />;
}

const STATUS_DOT: Record<ProviderSnapshot["status"], string> = {
  ready: "bg-success",
  unauthenticated: "bg-warning",
  unavailable: "bg-danger",
  probing: "bg-input",
  disabled: "bg-fg-faint",
};

export function providerSummary(provider: ProviderSnapshot): string {
  switch (provider.status) {
    case "ready":
      return `Ready · ${provider.models.length} model${provider.models.length === 1 ? "" : "s"}`;
    case "probing":
      return "Checking availability…";
    case "unauthenticated":
      return "Sign in required";
    case "unavailable":
      return "CLI not installed";
    case "disabled":
      return "Disabled";
  }
}

export type PillTone = "success" | "neutral" | "danger";

const PILL_TONE: Record<PillTone, { readonly pill: string; readonly dot: string }> = {
  success: { pill: "bg-success/12 text-success", dot: "bg-success" },
  neutral: { pill: "bg-fg/6 text-fg-muted", dot: "bg-fg-faint" },
  danger: { pill: "bg-danger/12 text-danger", dot: "bg-danger" },
};

export function StatusPill({
  tone,
  leading,
  children,
  className,
}: {
  readonly tone: PillTone;
  readonly leading?: ReactNode;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const look = PILL_TONE[tone];

  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-full shrink-0 items-center gap-1.5 rounded-full px-2 text-meta font-medium whitespace-nowrap",
        look.pill,
        className,
      )}
    >
      {leading ?? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", look.dot)} />}
      <span className="truncate">{children}</span>
    </span>
  );
}

export function Kbd({ children }: { readonly children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-chip bg-fg/6 px-1.5 font-mono text-meta text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)]">
      {children}
    </kbd>
  );
}
