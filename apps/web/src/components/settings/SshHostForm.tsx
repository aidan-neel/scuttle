import type { SshDeviceHostInput, SshDeviceHostTestResult } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { deviceApi } from "@/lib/device/deviceApi.ts";
import { SshHostFields, useSshHostFields } from "./SshHostFields.tsx";
import { EMPTY_SSH_FORM, SSH_FAILURE_GUIDANCE } from "./sshHostForm.ts";

export type SshTestState =
  | { readonly kind: "idle" }
  | { readonly kind: "testing" }
  | { readonly kind: "result"; readonly result: SshDeviceHostTestResult }
  | { readonly kind: "error"; readonly message: string };

export const runSshTest = async (input: SshDeviceHostInput): Promise<SshTestState> => {
  try {
    return { kind: "result", result: await deviceApi.testSshHost(input) };
  } catch (cause) {
    return {
      kind: "error",
      message: cause instanceof Error ? cause.message : "The connection test failed.",
    };
  }
};

const PLATFORM = { ios: "iOS", android: "Android" } as const;

export function SshTestOutcome({ state }: { readonly state: SshTestState }) {
  if (state.kind === "idle") return null;
  if (state.kind === "testing") {
    return <DotSpinner variant="working" label="Testing the connection" />;
  }
  if (state.kind === "error") {
    return (
      <p className="rounded-chip bg-danger/10 px-2 py-1 text-meta text-danger">{state.message}</p>
    );
  }
  const { result } = state;
  if (result.kind === "failed") {
    return (
      <div
        role="status"
        className="space-y-0.5 rounded-chip bg-danger/10 px-2 py-1.5 text-meta text-danger"
      >
        <p className="font-medium">{result.message}</p>
        <p className="text-danger/85">{SSH_FAILURE_GUIDANCE[result.reason]}</p>
      </div>
    );
  }
  const platforms = result.platforms
    .map((entry) => `${PLATFORM[entry.platform]} ${entry.available ? "ready" : "unavailable"}`)
    .join(" · ");

  return (
    <div
      role="status"
      className="space-y-0.5 rounded-chip bg-success/10 px-2 py-1.5 text-meta text-success"
    >
      <p className="font-medium">Connected · {platforms}</p>
      <p className="font-mono text-success/85">Node at {result.nodePath}</p>
    </div>
  );
}

interface SshHostFormProps {
  readonly onAdd: (input: SshDeviceHostInput) => Promise<string | null>;
  readonly onCancel: () => void;
}

/** Adds a Mac over SSH. Testing only probes the machine; it installs nothing. */
export function SshHostForm({ onAdd, onCancel }: SshHostFormProps) {
  const { fields, validated } = useSshHostFields(EMPTY_SSH_FORM);
  const [test, setTest] = useState<SshTestState>({ kind: "idle" });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const testConnection = async () => {
    const input = validated();
    if (input === null) return;
    setTest({ kind: "testing" });
    setTest(await runSshTest(input));
  };
  const add = async () => {
    const input = validated();
    if (input === null) return;
    setSaving(true);
    setSaveError(await onAdd(input));
    setSaving(false);
  };

  return (
    <form
      aria-label="Add machine over SSH"
      className="space-y-3 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <SshHostFields
        {...fields}
        examples={{ label: "MacBook Air", target: "aidan@aidans-macbook-air" }}
      />
      <SshTestOutcome state={test} />
      {saveError !== null && (
        <p role="alert" className="text-meta text-danger">
          {saveError}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" size="md" type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          variant="outline"
          size="md"
          type="button"
          disabled={test.kind === "testing"}
          onClick={() => void testConnection()}
        >
          Test connection
        </Button>
        <Button variant="primary" size="md" type="submit" disabled={saving}>
          Add machine
        </Button>
      </div>
    </form>
  );
}
