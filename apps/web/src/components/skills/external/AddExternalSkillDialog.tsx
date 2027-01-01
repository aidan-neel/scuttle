import { Dialog } from "@base-ui/react/dialog";
import { describeApiError } from "@scuttle/client-runtime";
import {
  type AddExternalSkillInput,
  DEFAULT_EXTERNAL_SKILL_CHECK_HOURS,
  type ExternalSkillActivation,
} from "@scuttle/contracts";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import {
  DialogAlert,
  DialogSettingRow,
  DialogSettings,
  DialogShell,
  DialogTitle,
} from "@/components/ui/DialogShell.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { ACTIVATION_OPTIONS, checkIntervalOptions } from "./options.ts";

interface AddExternalSkillDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAdd: (input: AddExternalSkillInput) => Promise<void>;
}

export function AddExternalSkillDialog({ open, onOpenChange, onAdd }: AddExternalSkillDialogProps) {
  const repositoryRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (next || !busy) onOpenChange(next);
      }}
      initialFocus={repositoryRef}
      className="top-[14vh] w-[min(30rem,calc(100vw-2rem))]"
    >
      <AddExternalSkillForm
        repositoryRef={repositoryRef}
        busy={busy}
        onBusyChange={setBusy}
        onAdd={onAdd}
        onClose={() => onOpenChange(false)}
      />
    </DialogShell>
  );
}

function AddExternalSkillForm({
  repositoryRef,
  busy,
  onBusyChange,
  onAdd,
  onClose,
}: {
  readonly repositoryRef: React.RefObject<HTMLInputElement | null>;
  readonly busy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onAdd: (input: AddExternalSkillInput) => Promise<void>;
  readonly onClose: () => void;
}) {
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [name, setName] = useState("");
  const [activation, setActivation] = useState<ExternalSkillActivation>("slash");
  const [checkHours, setCheckHours] = useState(DEFAULT_EXTERNAL_SKILL_CHECK_HOURS);
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ready = repoUrl.trim().length > 0 && !busy;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready) return;
    onBusyChange(true);
    setError(null);
    try {
      await onAdd({
        repoUrl: repoUrl.trim(),
        ...(branch.trim().length > 0 ? { branch: branch.trim() } : {}),
        ...(name.trim().length > 0 ? { id: name.trim() } : {}),
        activation,
        autoUpdate,
        checkIntervalHours: checkHours,
      });
      onClose();
    } catch (cause: unknown) {
      setError(describeApiError(cause, "Could not add the repository."));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)}>
      <div className="flex flex-col gap-4 px-5 pt-5 pb-4">
        <div className="flex flex-col gap-1.5">
          <DialogTitle>Add skill from Git</DialogTitle>
          <Dialog.Description className="text-label leading-5 text-fg-muted">
            Agents follow what a skill says, including after it updates. Add repositories you trust.
          </Dialog.Description>
        </div>

        <Field
          label="Repository"
          inputRef={repositoryRef}
          value={repoUrl}
          placeholder="owner/repository or https://…"
          disabled={busy}
          onChange={setRepoUrl}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Branch"
            value={branch}
            placeholder="Default"
            disabled={busy}
            onChange={setBranch}
          />
          <Field
            label="Name"
            value={name}
            placeholder="Same as repository"
            disabled={busy}
            onChange={setName}
          />
        </div>
      </div>

      <DialogSettings>
        <DialogSettingRow label="Activation">
          <Picker
            label="Activation"
            variant="ghost"
            value={activation}
            options={ACTIVATION_OPTIONS}
            disabled={busy}
            onValueChange={setActivation}
          />
        </DialogSettingRow>
        <DialogSettingRow label="Check for updates">
          <Picker
            label="Check for updates"
            variant="ghost"
            value={String(checkHours)}
            options={checkIntervalOptions(checkHours)}
            disabled={busy}
            onValueChange={(hours) => setCheckHours(Number(hours))}
          />
        </DialogSettingRow>
        <DialogSettingRow label="Install updates automatically">
          <Switch
            checked={autoUpdate}
            disabled={busy}
            aria-label="Install updates automatically"
            onCheckedChange={setAutoUpdate}
          />
        </DialogSettingRow>
      </DialogSettings>

      {error !== null && (
        <div className="px-5 pt-3">
          <DialogAlert message={error} wrap />
        </div>
      )}
      <div className="flex items-center justify-end gap-2 py-4 pr-4 pl-5">
        <Button type="button" variant="ghost" size="dialog" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="keycap" size="dialog" disabled={!ready}>
          {busy && <DotSpinner variant="working" label="Cloning" />}
          {busy ? "Cloning…" : "Add skill"}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  inputRef,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly inputRef?: React.RefObject<HTMLInputElement | null>;
  readonly value: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-meta font-medium text-fg-secondary">{label}</span>
      <input
        ref={inputRef}
        type="text"
        value={value}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-9 w-full rounded-control bg-chrome px-3 text-label text-fg shadow-raised outline-none placeholder:text-fg-faint focus:shadow-focus disabled:opacity-50"
      />
    </label>
  );
}
