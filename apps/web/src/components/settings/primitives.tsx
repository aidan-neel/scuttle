import {
  InfoCircle as InfoCircleIcon,
  Search as SearchIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { ProviderSnapshot } from "@scuttle/contracts";
import { type ReactNode, useRef } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerProps } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils";
import { AnchoredGroup } from "./AnchoredGroup.tsx";

export const SETTINGS_STACK = "flex flex-col gap-9";

export function SettingsHeader({
  title,
  action,
}: {
  readonly title: string;
  readonly action?: ReactNode;
}) {
  return (
    <header className="flex min-h-7 items-center justify-between gap-3">
      <h1 className="font-display text-[1.375rem] leading-7 font-medium tracking-tight text-fg">
        {title}
      </h1>
      {action}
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
    <div className="flex min-h-6 items-end justify-between gap-3">
      <div className="min-w-0">
        {title !== undefined && <h2 className="text-body font-medium text-fg">{title}</h2>}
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
      <div className={cn("overflow-hidden rounded-card bg-panel shadow-raised py-1", className)}>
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

export function SettingsEmpty({
  icon,
  title,
  description,
  action,
}: {
  readonly icon: UiIcon;
  readonly title: string;
  readonly description?: string;
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="grid size-9 place-items-center rounded-full bg-fg/6 text-fg-muted">
        <Icon icon={icon} className="size-[1.1875rem]" />
      </span>
      <div>
        <p className="text-body font-medium text-fg">{title}</p>
        {description !== undefined && (
          <p className="mt-0.5 max-w-sm text-label text-balance text-fg-muted">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export function SettingsRow({
  title,
  hint,
  description,
  control,
  disabled = false,
}: {
  readonly title: ReactNode;
  /** Explains the setting from a tooltip on an info icon beside the title. */
  readonly hint?: string | undefined;
  readonly description?: ReactNode;
  readonly control?: ReactNode;
  /** Dims the text to match a control that is disabled. */
  readonly disabled?: boolean;
}) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2">
      <div
        className={cn(
          "min-w-0 flex-1 basis-56 transition-opacity duration-(--dur-hover)",
          disabled && "opacity-50",
        )}
      >
        <div className="flex items-center gap-1.5 text-body text-fg">
          {title}
          {hint !== undefined && <SettingHint hint={hint} />}
        </div>
        {description !== undefined && (
          <div className="mt-0.5 text-label text-fg-muted">{description}</div>
        )}
      </div>
      {control !== undefined && <div className="shrink-0">{control}</div>}
    </div>
  );
}

function SettingHint({ hint }: { readonly hint: string }) {
  return (
    <Tooltip content={hint} delay={0}>
      <button
        type="button"
        tabIndex={0}
        aria-label={hint}
        className="inline-flex size-5 shrink-0 cursor-default items-center justify-center rounded-chip text-fg-faint outline-none transition-colors duration-(--dur-hover) hover:text-fg-secondary focus-visible:shadow-focus"
      >
        <Icon icon={InfoCircleIcon} className="size-[0.9375rem]" />
      </button>
    </Tooltip>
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
  hint,
  description,
  ...picker
}: Omit<PickerProps<Value>, "label"> & {
  readonly title: string;
  readonly hint?: string;
  readonly description?: ReactNode;
}) {
  return (
    <SettingsRow
      title={title}
      hint={hint}
      description={description}
      disabled={picker.disabled ?? false}
      control={<Picker label={title} variant="field" {...picker} />}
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
        "h-8 w-full rounded-control bg-fg/7 shadow-raised px-2.5 text-label text-fg outline-none placeholder:text-fg-faint focus:shadow-focus sm:w-60",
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
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <label
      className={cn(
        "flex h-8.5 items-center gap-2 rounded-row bg-fg/6 shadow-raised px-2.5 transition-colors duration-(--dur-hover) focus-within:bg-fg/9",
        className,
      )}
    >
      <Icon icon={SearchIcon} className="size-[0.9375rem] shrink-0 text-fg-faint" />
      <input
        ref={inputRef}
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
      {value !== "" && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            inputRef.current?.focus();
          }}
        >
          <Icon icon={XIcon} />
        </Button>
      )}
    </label>
  );
}

export function providerSummary(provider: ProviderSnapshot): string {
  switch (provider.status) {
    case "ready":
      return `Ready with ${provider.models.length} model${provider.models.length === 1 ? "" : "s"}`;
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
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-chip bg-fg/6 px-1.5 font-mono text-meta text-fg-secondary">
      {children}
    </kbd>
  );
}
