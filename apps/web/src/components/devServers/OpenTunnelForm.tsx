import { type EnvironmentId, NetworkPort } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { linkedList, useLinkedEnvironments } from "@/components/environment/linkedEnvironments.ts";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { getDevServerApi } from "./devServerClient.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import { FormField, FormRow, ServiceForm } from "./ServiceForm.tsx";
import { usePendingAction } from "./usePendingAction.ts";

const isPort = Schema.is(NetworkPort);

type TunnelTarget = EnvironmentId | "local";

export function OpenTunnelForm({ onDone }: { readonly onDone: () => void }) {
  const [linked] = useLinkedEnvironments(true);
  const [target, setTarget] = useState<TunnelTarget>("local");
  const [port, setPort] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const { busy, error, run } = usePendingAction();
  const environments = linkedList(linked);
  const machines: ReadonlyArray<PickerOption<TunnelTarget>> = [
    { value: "local", label: "This machine" },
    ...environments.map((environment) => ({ value: environment.id, label: environment.name })),
  ];

  const open = () => {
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
    <ServiceForm
      label="Open tunnel"
      submitLabel="Open"
      busy={busy}
      error={invalid ?? error}
      onSubmit={open}
      onCancel={onDone}
    >
      <FormField
        label="Port"
        autoFocus
        required
        inputMode="numeric"
        placeholder="3000"
        value={port}
        onValueChange={setPort}
        className="font-mono tabular-nums"
      />
      {environments.length > 0 && (
        <FormRow label="Machine">
          <Picker
            label="Machine"
            variant="field"
            value={target}
            options={machines}
            onValueChange={setTarget}
            className="h-7 min-w-0 flex-1"
          />
        </FormRow>
      )}
    </ServiceForm>
  );
}
