import type { ComponentProps, FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { cn } from "@/lib/utils.ts";

interface ServiceFormProps {
  readonly label: string;
  readonly submitLabel: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
  readonly children: ReactNode;
}

export function ServiceForm({
  label,
  submitLabel,
  busy,
  error,
  onSubmit,
  onCancel,
  children,
}: ServiceFormProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <form aria-label={label} onSubmit={submit} className="flex flex-col gap-1.5 px-2 pt-1 pb-2">
      {children}
      {error !== null && (
        <p role="alert" className="text-meta break-words text-danger">
          {error}
        </p>
      )}
      <div className="mt-0.5 flex justify-end gap-1.5">
        <Button type="button" tabIndex={0} variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" tabIndex={0} variant="primary" size="sm" disabled={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function FormRow({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="w-16 shrink-0 text-label text-fg-muted">
        {label}
      </span>
      {children}
    </div>
  );
}

interface FormFieldProps extends Omit<ComponentProps<"input">, "value" | "onChange"> {
  readonly label: string;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
}

export function FormField({ label, onValueChange, className, ...input }: FormFieldProps) {
  return (
    <FormRow label={label}>
      <input
        {...input}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onValueChange(event.target.value)}
        className={cn(
          "h-7 min-w-0 flex-1 rounded-control bg-fg/7 shadow-raised px-2 text-label text-fg outline-none placeholder:text-fg-faint focus:shadow-focus",
          className,
        )}
      />
    </FormRow>
  );
}
