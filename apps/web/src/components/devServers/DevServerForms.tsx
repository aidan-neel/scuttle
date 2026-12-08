import { type EnvironmentId, NetworkPort } from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { type FormEvent, useState } from "react";
import { linkedList, useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import { getDevServerApi } from "./devServerClient.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import { FIELD_CLASS, usePendingAction } from "./RowParts.tsx";

const isPort = Schema.is(NetworkPort);

const FORM_CLASS = "mt-1.5 flex flex-col gap-1.5 rounded-card bg-fg/3 p-2";

function FormFooter({
  busy,
  error,
  submitLabel,
  onCancel,
}: {
  readonly busy: boolean;
  readonly error: string | null;
  readonly submitLabel: string;
  readonly onCancel: () => void;
}) {
  return (
    <>
      {error !== null && (
        <p role="alert" className="text-meta break-words text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy}>
          {submitLabel}
        </Button>
      </div>
    </>
  );
}

interface StartFormProps {
  readonly projectId: ProjectId;
  readonly threadId: ThreadId | undefined;
  readonly defaultCwd: string;
  readonly onDone: () => void;
}

export function StartDevServerForm({ projectId, threadId, defaultCwd, onDone }: StartFormProps) {
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [cwd, setCwd] = useState(defaultCwd);
  const { busy, error, run } = usePendingAction();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run("Couldn’t start the dev server.", async () => {
      const api = await getDevServerApi();
      const trimmedName = name.trim();
      const { server } = await api.startDevServer({
        command: command.trim(),
        cwd: cwd.trim(),
        projectId,
        ...(threadId === undefined ? {} : { threadId }),
        ...(trimmedName === "" ? {} : { name: trimmedName }),
      });
      dispatchDevServerEvent({ kind: "devServer.updated", server });
      onDone();
    });
  };

  return (
    <form aria-label="Start dev server" onSubmit={submit} className={FORM_CLASS}>
      <input
        aria-label="Name"
        autoFocus
        placeholder="Name (optional)"
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={FIELD_CLASS}
      />
      <input
        aria-label="Command"
        placeholder="bun run dev"
        required
        value={command}
        onChange={(event) => setCommand(event.target.value)}
        className={cn(FIELD_CLASS, "font-mono")}
      />
      <input
        aria-label="Working directory"
        required
        value={cwd}
        onChange={(event) => setCwd(event.target.value)}
        className={cn(FIELD_CLASS, "font-mono")}
      />
      <FormFooter busy={busy} error={error} submitLabel="Start" onCancel={onDone} />
    </form>
  );
}

type TunnelTarget = EnvironmentId | "local";

export function OpenTunnelForm({ onDone }: { readonly onDone: () => void }) {
  const [linked] = useLinkedEnvironments(true);
  const [target, setTarget] = useState<TunnelTarget>("local");
  const [port, setPort] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const { busy, error, run } = usePendingAction();
  const environments = linkedList(linked);
  const options: ReadonlyArray<PickerOption<TunnelTarget>> = [
    { value: "local", label: "This machine" },
    ...environments.map((environment) => ({ value: environment.id, label: environment.name })),
  ];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const remotePort = Number(port);
    if (!isPort(remotePort)) {
      setInvalid("Enter a port from 1 to 65535.");
      return;
    }
    setInvalid(null);
    void run("Couldn’t open the tunnel.", async () => {
      const api = await getDevServerApi();
      const { tunnel } = await api.openTunnel({
        remotePort,
        ...(target === "local" ? {} : { environmentId: target }),
      });
      dispatchDevServerEvent({ kind: "tunnel.updated", tunnel });
      onDone();
    });
  };

  return (
    <form aria-label="Open tunnel" onSubmit={submit} className={FORM_CLASS}>
      <div className="flex gap-1.5">
        <Picker
          label="Environment"
          variant="field"
          value={target}
          options={options}
          onValueChange={setTarget}
          className="min-w-0 flex-1"
        />
        <input
          aria-label="Port"
          autoFocus
          inputMode="numeric"
          placeholder="Port"
          required
          value={port}
          onChange={(event) => setPort(event.target.value)}
          className={cn(FIELD_CLASS, "w-20 font-mono tabular-nums")}
        />
      </div>
      <FormFooter busy={busy} error={invalid ?? error} submitLabel="Open" onCancel={onDone} />
    </form>
  );
}
