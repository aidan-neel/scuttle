import { ExternalLink as ExternalLinkIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import { describeApiError, resourceValue, type ScuttleHatchApi } from "@scuttle/client-runtime";
import type { HatchMachine, HatchStatus } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { CopyCodeButton } from "@/components/account/CopyCodeButton.tsx";
import { externalHref, openExternalUrl } from "@/components/git/gitApi.ts";
import { Button } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import {
  getHatchApi,
  isCreatingMachine,
  refreshHatch,
  useHatchSizes,
  useHatchStatus,
} from "@/lib/hatch.ts";
import { refreshSshEnvironments } from "@/lib/sshEnvironments.ts";
import { HatchMachineForm } from "./HatchMachineForm.tsx";
import { SettingsGroup, SettingsRow, StatusPill, TextField } from "./primitives.tsx";

type Connected = Extract<HatchStatus, { kind: "connected" }>;
type Approving = Extract<HatchStatus, { kind: "approving" }>;

/** Runs one change on the server and returns why it failed, or null. */
const change = async (
  run: (api: ScuttleHatchApi) => Promise<HatchStatus>,
  fallback: string,
): Promise<string | null> => {
  try {
    const status = await run(await getHatchApi());
    if (status.kind === "approving") openApproval(status);
    return null;
  } catch (cause) {
    return describeApiError(cause, fallback);
  } finally {
    refreshHatch();
  }
};

const openApproval = ({ approvalUrl }: Approving) => {
  const href = externalHref(approvalUrl);
  if (href !== null) openExternalUrl(href);
};

function ConnectForm({
  initialAddress,
  label,
}: {
  readonly initialAddress: string;
  readonly label: string;
}) {
  const [address, setAddress] = useState(initialAddress);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = async () => {
    if (connecting) return;
    setConnecting(true);
    setError(await change((api) => api.connect(address), "Couldn’t connect to hatch."));
    setConnecting(false);
  };

  return (
    <form
      aria-label="Connect hatch"
      className="space-y-2 px-4 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <TextField
          label="hatch address"
          placeholder="https://hatch.example.com"
          value={address}
          onChange={setAddress}
          className="min-w-0 flex-1 basis-56 sm:w-auto"
        />
        <Button
          variant="secondary"
          size="lg"
          type="submit"
          disabled={connecting || address.trim() === ""}
        >
          {connecting && <DotSpinner variant="working" label="Connecting" />}
          {label}
        </Button>
      </div>
      {error !== null && (
        <p role="alert" className="text-meta break-words text-danger">
          {error}
        </p>
      )}
    </form>
  );
}

function ApprovalCode({ status }: { readonly status: Approving }) {
  return (
    <div role="group" aria-label="hatch code" className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 font-mono text-[1.1875rem] leading-7 font-medium tracking-[0.12em] text-fg select-all">
          {status.userCode}
        </div>
        <CopyCodeButton code={status.userCode} />
        <Button
          variant="ghost"
          size="md"
          onClick={() => void change((api) => api.disconnect(), "Couldn’t cancel.")}
        >
          Cancel
        </Button>
        <Button variant="primary" size="md" onClick={() => openApproval(status)}>
          <Icon icon={ExternalLinkIcon} />
          Open hatch
        </Button>
      </div>
      <div className="flex items-center gap-1.5 text-label text-fg-muted">
        <DotSpinner variant="loading" label="Waiting for approval" />
        <span className="min-w-0 break-words">
          Check that {status.address} shows this code, then select Connect there.
        </span>
      </div>
    </div>
  );
}

function MachineRow({ machine }: { readonly machine: HatchMachine }) {
  const [error, setError] = useState<string | null>(null);
  const failed = machine.kind === "failed";

  return (
    <div className="space-y-1.5 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="min-w-0 flex-1 basis-40 truncate text-body font-medium text-fg">
          {machine.name}
        </span>
        {failed ? (
          <Button
            variant="secondary"
            size="md"
            onClick={async () =>
              setError(await change((api) => api.retryMachine(), "Couldn’t try again."))
            }
          >
            Try again
          </Button>
        ) : (
          <span role="status" className="flex items-center gap-1.5 text-label text-fg-muted">
            <DotSpinner variant="loading" label="" />
            {machine.progress}…
          </span>
        )}
      </div>
      {failed && (
        <p role="alert" className="text-meta break-words text-danger">
          {error ?? machine.message}
        </p>
      )}
    </div>
  );
}

function ConnectedRows({ status }: { readonly status: Connected }) {
  const sizes = useHatchSizes();
  const { refreshFleet } = useFleet();
  const [adding, setAdding] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { machine } = status;
  const creating = isCreatingMachine(status);

  useEffect(() => {
    if (!creating) return;
    return () => {
      refreshSshEnvironments();
      refreshFleet();
    };
  }, [creating]);

  return (
    <>
      <SettingsRow
        title={
          <>
            <span className="truncate">{status.address}</span>
            <StatusPill tone="success">Connected</StatusPill>
          </>
        }
        description={`Signed in as ${status.user}`}
        control={
          <div className="-mr-2 flex items-center gap-1.5">
            {!creating && !adding && (
              <Button variant="secondary" size="md" onClick={() => setAdding(true)}>
                <Icon icon={PlusIcon} />
                New machine
              </Button>
            )}
            <Button variant="ghost" size="md" onClick={() => setConfirmOpen(true)}>
              Disconnect
            </Button>
          </div>
        }
      />
      {machine !== null && <MachineRow machine={machine} />}
      {adding && (
        <HatchMachineForm
          offered={resourceValue(sizes) ?? null}
          onCreate={async (input) => {
            const error = await change(
              (api) => api.createMachine(input),
              "Couldn’t create the machine.",
            );
            if (error === null) setAdding(false);
            return error;
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Disconnect hatch?"
        description="Scuttle forgets hatch’s token and SSH key, so it can’t reach the machines you made until you connect again. To revoke them, also select Disconnect for Scuttle on hatch’s Account page. Your machines and their files stay on hatch."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          const error = await change((api) => api.disconnect(), "Couldn’t disconnect.");
          if (error !== null) throw new Error(error);
        }}
      />
    </>
  );
}

export function HatchGroup() {
  const load = useHatchStatus();
  const status = resourceValue(load);
  const error =
    status?.kind === "disconnected" || status?.kind === "expired"
      ? status.error
      : load.kind === "failed"
        ? load.error
        : null;

  return (
    <SettingsGroup title="hatch machines">
      {status?.kind === "disconnected" && (
        <>
          <p className="px-4 pt-2 text-label text-fg-muted">
            Make machines on a hatch server you have an account on. Each one installs Scuttle,
            sleeps when idle, and becomes an SSH host below.
          </p>
          <ConnectForm initialAddress="" label="Connect" />
        </>
      )}
      {status?.kind === "expired" && (
        <>
          <p className="px-4 pt-2 text-label text-fg-muted">
            hatch no longer accepts this connection. Connect again to reach your machines.
          </p>
          <ConnectForm initialAddress={status.address} label="Connect again" />
        </>
      )}
      {status?.kind === "approving" && <ApprovalCode status={status} />}
      {status?.kind === "connected" && <ConnectedRows status={status} />}
      {error !== null && (
        <p role="alert" className="px-4 py-2 text-meta break-words text-danger">
          {error}
        </p>
      )}
    </SettingsGroup>
  );
}
