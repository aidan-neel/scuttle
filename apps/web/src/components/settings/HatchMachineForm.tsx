import type { HatchMachineInput, HatchSizeList } from "@scuttle/contracts";
import { HatchMachineName } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { TextField } from "./primitives.tsx";

const isMachineName = Schema.is(HatchMachineName);

export function HatchMachineForm({
  offered,
  onCreate,
  onCancel,
}: {
  /** Null until hatch has said which sizes it offers. */
  readonly offered: HatchSizeList | null;
  /** Starts the machine and returns why it couldn't, or null. */
  readonly onCreate: (input: HatchMachineInput) => Promise<string | null>;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [size, setSize] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (creating) return;
    if (!isMachineName(name)) {
      setError("Use up to 63 lowercase letters, digits and hyphens for the name.");
      return;
    }
    setCreating(true);
    setError(
      await onCreate({
        name,
        ...(size === null ? {} : { size }),
        ...(repo.trim() === "" ? {} : { repo: repo.trim() }),
      }),
    );
    setCreating(false);
  };

  return (
    <form
      aria-label="New machine"
      className="space-y-3 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void create();
      }}
    >
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="text-meta text-fg-muted">Name</span>
          <TextField
            label="Name"
            placeholder="api-work"
            value={name}
            onChange={setName}
            className="sm:w-full"
          />
        </label>
        <label className="space-y-1">
          <span className="text-meta text-fg-muted">Git repository (optional)</span>
          <TextField
            label="Git repository (optional)"
            placeholder="https://github.com/org/app.git"
            value={repo}
            onChange={setRepo}
            className="sm:w-full"
          />
        </label>
      </div>
      {error !== null && (
        <p role="alert" className="text-meta break-words text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {offered !== null && offered.sizes.length > 0 && (
          <Picker
            label="Size"
            variant="field"
            className="mr-auto"
            value={size ?? offered.defaultSize}
            options={offered.sizes.map(({ name: value, cpu, memory }) => ({
              value,
              label: `${value} · ${cpu} CPU · ${memory}`,
            }))}
            onValueChange={setSize}
            disabled={creating}
          />
        )}
        <Button variant="ghost" size="md" type="button" disabled={creating} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" size="md" type="submit" disabled={creating}>
          {creating && <DotSpinner variant="working" label="Creating" />}
          Create machine
        </Button>
      </div>
    </form>
  );
}
