import type { SshEnvironmentInput } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Checkbox } from "@/components/ui/Checkbox.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { SshConfigHostPicker } from "./SshConfigHostPicker.tsx";
import { SshHostFields, useSshHostFields } from "./SshHostFields.tsx";
import { EMPTY_SSH_FORM, toSshFormValues } from "./sshHostForm.ts";

interface SshEnvironmentFormProps {
  /** The saved host being edited, or null to add one. */
  readonly host: SshEnvironmentInput | null;
  /** Saves the host and returns why it couldn't, or null once it is saved. */
  readonly onSave: (input: SshEnvironmentInput) => Promise<string | null>;
  readonly onCancel: () => void;
}

export function SshEnvironmentForm({ host, onSave, onCancel }: SshEnvironmentFormProps) {
  const { fields, fill, validated } = useSshHostFields(
    host === null ? EMPTY_SSH_FORM : toSshFormValues(host),
  );
  const [connectOnDemand, setConnectOnDemand] = useState(host?.connectOnDemand === true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const input = validated();
    if (input === null || saving) return;
    setSaving(true);
    setError(null);
    setError(await onSave(connectOnDemand ? { ...input, connectOnDemand } : input));
    setSaving(false);
  };

  return (
    <form
      aria-label={host === null ? "Add SSH host" : `Edit ${host.label}`}
      className="space-y-3 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {host === null && (
        <SshConfigHostPicker
          target={fields.values.target}
          disabled={saving}
          onPick={(alias) => fill({ ...EMPTY_SSH_FORM, label: alias, target: alias })}
        />
      )}
      <SshHostFields {...fields} examples={{ label: "Build server", target: "user@host" }} />
      <div className="space-y-0.5">
        <Checkbox checked={connectOnDemand} onCheckedChange={setConnectOnDemand} disabled={saving}>
          Connect only when used
        </Checkbox>
        <p className="pl-6 text-meta text-fg-muted">
          For a machine that sleeps when idle and wakes when you log in.
        </p>
      </div>
      {error !== null && (
        <p role="alert" className="text-meta break-words text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="md" type="button" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" size="md" type="submit" disabled={saving}>
          {saving && <DotSpinner variant="working" label="Connecting" />}
          {saving ? "Connecting…" : host === null ? "Add host" : "Save"}
        </Button>
      </div>
    </form>
  );
}
