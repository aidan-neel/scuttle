import { useState } from "react";
import { cn } from "@/lib/utils";
import { TextField } from "./primitives.tsx";
import { parseSshForm, type SshFormField, type SshFormValues } from "./sshHostForm.ts";

type SshFormErrors = Partial<Record<SshFormField, string>>;

const FIELDS: ReadonlyArray<{
  readonly field: SshFormField;
  readonly label: string;
  readonly mono: boolean;
}> = [
  { field: "label", label: "Name", mono: false },
  { field: "target", label: "SSH target", mono: true },
  { field: "port", label: "Port (optional)", mono: true },
  { field: "identityFile", label: "Key file (optional)", mono: true },
];

export const useSshHostFields = (initial: SshFormValues) => {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<SshFormErrors>({});
  const onChange = (field: SshFormField, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const fill = (next: SshFormValues) => {
    setValues(next);
    setErrors({});
  };

  /** Shows the field errors, or returns the input when there are none. */
  const validated = () => {
    const parsed = parseSshForm(values);
    setErrors(parsed.kind === "invalid" ? parsed.errors : {});
    return parsed.kind === "ok" ? parsed.input : null;
  };

  return { fields: { values, errors, onChange }, fill, validated };
};

export function SshHostFields({
  values,
  errors,
  onChange,
  examples,
}: {
  readonly values: SshFormValues;
  readonly errors: SshFormErrors;
  readonly onChange: (field: SshFormField, value: string) => void;
  readonly examples: Pick<SshFormValues, "label" | "target">;
}) {
  const placeholders = { port: "22", identityFile: "~/.ssh/id_ed25519", ...examples };

  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {FIELDS.map(({ field, label, mono }) => (
        <label key={field} className="space-y-1">
          <span className="text-meta text-fg-muted">{label}</span>
          <TextField
            label={label}
            placeholder={placeholders[field]}
            value={values[field]}
            mono={mono}
            onChange={(value) => onChange(field, value)}
            className={cn(
              "sm:w-full",
              errors[field] !== undefined && "shadow-[inset_0_0_0_1px_var(--color-danger)]",
            )}
          />
          {errors[field] !== undefined && (
            <span className="block text-meta text-danger">{errors[field]}</span>
          )}
        </label>
      ))}
    </div>
  );
}
