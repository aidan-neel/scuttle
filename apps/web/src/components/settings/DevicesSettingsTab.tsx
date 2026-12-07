import { Plus as PlusIcon, TrashTwo as TrashTwoIcon } from "@mynaui/icons-react";
import type {
  DeviceHostStatus,
  DeviceHostSummary,
  DeviceServiceState,
  DeviceToolVersion,
  SshDeviceHostConfig,
  SshDeviceHostInput,
  UpdateDeviceSettingsInput,
} from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { deviceApi } from "@/lib/device/deviceApi.ts";
import { applyDeviceState, refreshDeviceState, useDeviceState } from "@/lib/device/deviceState.ts";
import { type PillTone, SettingsGroup, SettingsRow, StatusPill, SwitchRow } from "./primitives.tsx";
import { runSshTest, SshHostForm, SshTestOutcome, type SshTestState } from "./SshHostForm.tsx";

const STATUS: Record<DeviceHostStatus, { readonly tone: PillTone; readonly label: string }> = {
  idle: { tone: "neutral", label: "Idle" },
  starting: { tone: "neutral", label: "Starting" },
  ready: { tone: "success", label: "Running" },
  failed: { tone: "danger", label: "Failed" },
  unavailable: { tone: "neutral", label: "Unavailable" },
};

const describe = (cause: unknown, fallback: string) =>
  cause instanceof Error && cause.message.length > 0 ? cause.message : fallback;

export const toolLine = (name: string, tool: DeviceToolVersion | undefined) => {
  if (tool === undefined) return `${name}: unknown`;
  const { requiredVersion, installedVersions, runningVersion } = tool;
  const others = installedVersions.filter((version) => version !== requiredVersion);
  const installed = installedVersions.includes(requiredVersion)
    ? "installed"
    : others.length > 0
      ? `installed ${others.join(", ")}`
      : "not installed";
  const running =
    runningVersion === null
      ? ""
      : runningVersion === requiredVersion
        ? " · running"
        : ` · running ${runningVersion}`;

  return `${name} ${requiredVersion} · ${installed}${running}`;
};

function HostStatus({ host }: { readonly host: DeviceHostSummary | undefined }) {
  if (host === undefined) return <StatusPill tone="neutral">Not checked</StatusPill>;
  const look = STATUS[host.status];
  return <StatusPill tone={look.tone}>{look.label}</StatusPill>;
}

function LocalMachineGroup({ host }: { readonly host: DeviceHostSummary | undefined }) {
  return (
    <SettingsGroup title="Local machine" action={<HostStatus host={host} />}>
      {(host?.platforms ?? []).map((entry) => (
        <SettingsRow
          key={entry.platform}
          title={entry.platform === "ios" ? "iOS (xcrun simctl)" : "Android SDK"}
          description={entry.available ? "Available" : entry.reason}
          control={
            <StatusPill tone={entry.available ? "success" : "neutral"}>
              {entry.available ? "Ready" : "Missing"}
            </StatusPill>
          }
        />
      ))}
      <SettingsRow
        title="Tools"
        description={
          <span className="block space-y-0.5 font-mono text-meta">
            <span className="block">{toolLine("expo-device-hub", host?.toolVersions?.hub)}</span>
            <span className="block">{toolLine("agent-device", host?.toolVersions?.agent)}</span>
          </span>
        }
      />
      {host?.error !== undefined && (
        <p className="px-4 py-2.5 text-meta text-danger">{host.error}</p>
      )}
    </SettingsGroup>
  );
}

function SshHostRow({
  config,
  host,
  onRemove,
}: {
  readonly config: SshDeviceHostConfig;
  readonly host: DeviceHostSummary | undefined;
  readonly onRemove: () => Promise<void>;
}) {
  const [test, setTest] = useState<SshTestState>({ kind: "idle" });
  const [removing, setRemoving] = useState(false);
  const { id: _id, ...input } = config;
  const address = `${config.target}${config.port === undefined ? "" : `:${config.port}`}`;

  return (
    <div className="space-y-2 px-4 py-3" data-ssh-host={config.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex items-center gap-2">
            <span className="truncate text-body text-fg">{config.label}</span>
            <HostStatus host={host} />
          </div>
          <p className="truncate font-mono text-meta text-fg-muted">{address}</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={test.kind === "testing"}
          onClick={() => {
            setTest({ kind: "testing" });
            void runSshTest(input).then(setTest);
          }}
        >
          Test connection
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Remove ${config.label}`}
          disabled={removing}
          className="hover:text-danger"
          onClick={() => {
            setRemoving(true);
            void onRemove().finally(() => setRemoving(false));
          }}
        >
          <Icon icon={TrashTwoIcon} />
          Remove
        </Button>
      </div>
      {host?.error !== undefined && <p className="text-meta text-danger">{host.error}</p>}
      <SshTestOutcome state={test} />
    </div>
  );
}

function DevicesBody({ state }: { readonly state: DeviceServiceState }) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { settings, hosts } = state;
  const hostById = (id: string) => hosts.find((host) => host.id === id);

  const update = async (input: UpdateDeviceSettingsInput) => {
    setSaving(true);
    setError(null);
    try {
      applyDeviceState(await deviceApi.updateSettings(input));
    } catch (cause) {
      setError(describe(cause, "Could not save device settings."));
    } finally {
      setSaving(false);
    }
  };
  const add = async (input: SshDeviceHostInput) => {
    try {
      applyDeviceState(await deviceApi.addSshHost(input));
      setAdding(false);
      return null;
    } catch (cause) {
      return describe(cause, "Could not add the machine.");
    }
  };
  const remove = async (config: SshDeviceHostConfig) => {
    setError(null);
    try {
      applyDeviceState(await deviceApi.removeSshHost(config.id));
    } catch (cause) {
      setError(describe(cause, `Could not remove ${config.label}.`));
    }
  };

  return (
    <>
      {error !== null && (
        <p role="alert" className="rounded-card bg-danger/10 px-3 py-2 text-label text-danger">
          {error}
        </p>
      )}
      <SettingsGroup>
        <SwitchRow
          title="Use Simulators & Emulators"
          description="Show live iOS Simulators and Android Emulators in a thread's Simulator tab."
          checked={settings.enabled}
          disabled={saving}
          onCheckedChange={(enabled) => void update({ enabled })}
        />
        <SwitchRow
          title="Agents can use devices"
          description="Lets agents call the scuttle_device_* MCP tools and drive devices through agent-device. Off keeps devices yours alone."
          checked={settings.agentsCanUseDevices}
          disabled={saving}
          onCheckedChange={(agentsCanUseDevices) => void update({ agentsCanUseDevices })}
        />
      </SettingsGroup>
      <LocalMachineGroup host={hosts.find((host) => host.kind === "local")} />
      <SettingsGroup
        title="Remote machines over SSH"
        action={
          adding ? undefined : (
            <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
              <Icon icon={PlusIcon} />
              Add machine over SSH
            </Button>
          )
        }
      >
        {settings.sshHosts.length === 0 && !adding && (
          <p className="px-4 py-3 text-label text-fg-muted">
            Stream a Mac's iOS Simulators here. Scuttle connects with your SSH keys and installs
            nothing until you open a device.
          </p>
        )}
        {settings.sshHosts.map((config) => (
          <SshHostRow
            key={config.id}
            config={config}
            host={hostById(config.id)}
            onRemove={() => remove(config)}
          />
        ))}
        {adding && <SshHostForm onAdd={add} onCancel={() => setAdding(false)} />}
      </SettingsGroup>
    </>
  );
}

export function DevicesSettingsTab() {
  const load = useDeviceState();
  if (load.kind === "loading")
    return <DotSpinner variant="working" label="Reading device settings" />;
  if (load.kind === "error") {
    return (
      <div className="space-y-2">
        <p className="text-label text-danger">{load.message}</p>
        <Button variant="outline" size="md" onClick={() => void refreshDeviceState()}>
          Try again
        </Button>
      </div>
    );
  }

  return <DevicesBody state={load.state} />;
}
