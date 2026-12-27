import { Plus as PlusIcon } from "@mynaui/icons-react";
import { describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { SshEnvironment, SshEnvironmentInput, SshEnvironmentState } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ON_DEMAND_LABEL, useFleet } from "@/lib/fleet.tsx";
import {
  getSshEnvironmentApi,
  refreshSshEnvironments,
  useSshEnvironments,
} from "@/lib/sshEnvironments.ts";
import { environmentPlatform } from "./cloudFormat.ts";
import { type PillTone, SettingsGroup, StatusPill } from "./primitives.tsx";
import { SshEnvironmentForm } from "./SshEnvironmentForm.tsx";

const STATUS: Record<
  SshEnvironmentState["kind"],
  { readonly tone: PillTone; readonly label: string }
> = {
  idle: { tone: "neutral", label: ON_DEMAND_LABEL },
  connecting: { tone: "neutral", label: "Connecting" },
  connected: { tone: "success", label: "Online" },
  failed: { tone: "danger", label: "Offline" },
};

const sshAddress = ({ target, port }: SshEnvironmentInput) =>
  port === undefined ? target : `${target}:${port}`;

function SshEnvironmentRow({
  host,
  onReconnect,
  onEdit,
  onRemove,
}: {
  readonly host: SshEnvironment;
  readonly onReconnect: () => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const { environment, ssh, state } = host;
  const status = STATUS[state.kind];
  const connectLabel = { idle: "Connect", failed: "Reconnect", connecting: null, connected: null }[
    state.kind
  ];
  const meta = [
    sshAddress(ssh),
    environmentPlatform(environment),
    `v${environment.scuttleVersion}`,
  ].join(" · ");

  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex min-w-0 items-center gap-2">
            <span title={environment.name} className="truncate text-body font-medium text-fg">
              {environment.name}
            </span>
            <StatusPill tone={status.tone}>{status.label}</StatusPill>
          </div>
          <div title={meta} className="mt-0.5 truncate text-label text-fg-muted">
            {meta}
          </div>
        </div>
        <div className="-mr-2 flex flex-wrap items-center justify-end gap-1.5">
          {connectLabel !== null && (
            <Button
              variant="secondary"
              size="md"
              aria-label={`${connectLabel} ${environment.name}`}
              onClick={onReconnect}
            >
              {connectLabel}
            </Button>
          )}
          <Button
            variant="ghost"
            size="md"
            aria-label={`Edit ${environment.name}`}
            onClick={onEdit}
          >
            Edit
          </Button>
          <Button
            variant="ghost"
            size="md"
            aria-label={`Remove ${environment.name}`}
            onClick={onRemove}
          >
            Remove
          </Button>
        </div>
      </div>
      {state.kind === "failed" && (
        <p className="text-meta break-words text-danger">{state.message}</p>
      )}
    </div>
  );
}

type Editing =
  | { readonly kind: "none" }
  | { readonly kind: "new" }
  | { readonly kind: "host"; readonly id: SshEnvironment["environment"]["id"] };

const NOT_EDITING: Editing = { kind: "none" };

export function SshEnvironmentsGroup() {
  const load = useSshEnvironments();
  const { refreshFleet } = useFleet();
  const [editing, setEditing] = useState<Editing>(NOT_EDITING);
  const [removing, setRemoving] = useState<SshEnvironment | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hosts = resourceValue(load)?.environments ?? [];
  const loadError = load.kind === "failed" ? load.error : null;
  const alert = error ?? loadError;

  const refresh = () => {
    refreshSshEnvironments();
    refreshFleet();
  };
  const save = async (input: SshEnvironmentInput) => {
    try {
      const api = await getSshEnvironmentApi();
      await (editing.kind === "host" ? api.update(editing.id, input) : api.add(input));
    } catch (cause) {
      return describeApiError(cause, "Couldn’t save the host.");
    }
    setEditing(NOT_EDITING);
    refresh();
    return null;
  };
  const reconnect = async (host: SshEnvironment) => {
    setError(null);
    try {
      await (await getSshEnvironmentApi()).reconnect(host.environment.id);
    } catch (cause) {
      setError(describeApiError(cause, `Couldn’t reconnect ${host.environment.name}.`));
    }
    refresh();
  };
  const remove = async () => {
    if (removing === null) return;
    setError(null);
    try {
      await (await getSshEnvironmentApi()).remove(removing.environment.id);
    } catch (cause) {
      setError(describeApiError(cause, `Couldn’t remove ${removing.environment.name}.`));
    }
    refresh();
  };

  return (
    <>
      <SettingsGroup
        title="SSH hosts"
        action={
          editing.kind === "new" ? undefined : (
            <Button variant="ghost" size="sm" onClick={() => setEditing({ kind: "new" })}>
              <Icon icon={PlusIcon} />
              Add SSH host
            </Button>
          )
        }
      >
        {load.kind === "ready" && hosts.length === 0 && editing.kind !== "new" && (
          <p className="px-4 py-3 text-label text-fg-muted">
            Run agents on a Linux or macOS machine you can reach with SSH. Scuttle must be installed
            there. It connects with your SSH keys, and you don’t need a Scuttle Connect account.
          </p>
        )}
        {hosts.map((host) => {
          const { id } = host.environment;
          return editing.kind === "host" && editing.id === id ? (
            <SshEnvironmentForm
              key={id}
              host={host.ssh}
              onSave={save}
              onCancel={() => setEditing(NOT_EDITING)}
            />
          ) : (
            <SshEnvironmentRow
              key={id}
              host={host}
              onReconnect={() => void reconnect(host)}
              onEdit={() => setEditing({ kind: "host", id })}
              onRemove={() => {
                setRemoving(host);
                setConfirmOpen(true);
              }}
            />
          );
        })}
        {editing.kind === "new" && (
          <SshEnvironmentForm host={null} onSave={save} onCancel={() => setEditing(NOT_EDITING)} />
        )}
        {alert !== null && (
          <p role="alert" className="px-4 py-2.5 text-meta break-words text-danger">
            {alert}
          </p>
        )}
      </SettingsGroup>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Remove ${removing?.environment.name ?? "this host"}?`}
        description="Scuttle closes the SSH connection. The server on the host keeps running, and its agents and threads stay there."
        confirmLabel="Remove"
        onConfirm={remove}
      />
    </>
  );
}
