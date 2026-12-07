import {
  Danger as DangerIcon,
  Play as PlayIcon,
  Power as PowerIcon,
  Refresh as RefreshIcon,
} from "@mynaui/icons-react";
import type { DeviceHostSummary, DeviceServiceState, DeviceSummary } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { DevicePicker, groupByHost, versionLabel } from "./DevicePicker.tsx";
import { LiveSimulator } from "./LiveSimulator.tsx";
import { useSimulatorDock } from "./simulatorDock.ts";
import { refOf, useDeviceOps } from "./useDeviceOps.ts";

const SETTINGS_LINK = { to: "/settings/$section", params: { section: "devices" } } as const;

export const pickDevice = (
  devices: ReadonlyArray<DeviceSummary>,
  chosen: { readonly hostId: string; readonly deviceId: string } | null,
): DeviceSummary | null =>
  devices.find((d) => chosen !== null && d.hostId === chosen.hostId && d.id === chosen.deviceId) ??
  devices.find((d) => d.booted) ??
  devices[0] ??
  null;

function HostNotices({ hosts }: { readonly hosts: ReadonlyArray<DeviceHostSummary> }) {
  const failing = hosts.filter((host) => host.status === "failed" && host.error !== undefined);
  if (failing.length === 0) return null;

  return (
    <div className="space-y-1.5 px-3 pt-3">
      {failing.map((host) => (
        <div
          key={host.id}
          className="flex items-start gap-2.5 rounded-card bg-panel px-3 py-2 shadow-raised"
        >
          <Icon icon={DangerIcon} className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <p className="text-label text-fg">{host.label}</p>
            <p className="line-clamp-2 text-meta text-fg-muted">{host.error}</p>
          </div>
          <Link {...SETTINGS_LINK} tabIndex={0} className={buttonClass("outline", "sm")}>
            Set up host
          </Link>
        </div>
      ))}
    </div>
  );
}

function Centered({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
      {children}
    </div>
  );
}

function NoHosts({ hosts }: { readonly hosts: ReadonlyArray<DeviceHostSummary> }) {
  const reasons = hosts.flatMap((host) =>
    host.platforms.flatMap((entry) => (entry.reason === null ? [] : [entry.reason])),
  );

  return (
    <Centered>
      <p className="text-body font-medium text-fg">No machine here can run simulators</p>
      <p className="max-w-xs text-label text-fg-muted">
        {reasons[0] ?? "iOS Simulators need a Mac."} Connect a Mac over SSH to stream its simulators
        here.
      </p>
      <Link {...SETTINGS_LINK} tabIndex={0} className={buttonClass("secondary", "md")}>
        Open Settings → Devices
      </Link>
    </Centered>
  );
}

function DeviceList({
  devices,
  booting,
  onBoot,
}: {
  readonly devices: ReadonlyArray<DeviceSummary>;
  readonly booting: boolean;
  readonly onBoot: (device: DeviceSummary) => void;
}) {
  return (
    <div className="scrollbar-none min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
      {groupByHost(devices).map((group) => (
        <section key={group.hostId} className="space-y-1.5">
          <h3 className="px-1 text-meta font-medium text-fg-muted">{group.label}</h3>
          <ul className="divide-y divide-line overflow-hidden rounded-card bg-panel shadow-raised">
            {group.devices.map((device) => (
              <li key={device.id} className="flex items-center gap-3 px-3 py-2">
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    device.booted ? "bg-success" : "bg-fg-faint/60",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-label text-fg">{device.name}</p>
                  <p className="text-meta text-fg-muted">{versionLabel(device)}</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={booting}
                  aria-label={`Boot ${device.name}`}
                  onClick={() => onBoot(device)}
                >
                  <Icon icon={PlayIcon} />
                  Boot
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function SimulatorWorkspace({ state }: { readonly state: DeviceServiceState }) {
  const dock = useSimulatorDock();
  const ops = useDeviceOps();
  const { devices, hosts } = state;
  const selected = pickDevice(devices, dock.selected);
  const usable = hosts.some((host) => host.status !== "unavailable");

  const boot = async (device: DeviceSummary) => {
    const session = await ops.boot(device);
    if (session !== null) dock.select({ hostId: session.hostId, deviceId: session.deviceId });
  };
  const powerOff = async (device: DeviceSummary) => {
    await ops.shutdown(device);
    dock.select(refOf(device));
  };

  const body = () => {
    if (!usable) return <NoHosts hosts={hosts} />;
    if (devices.length === 0) {
      return (
        <Centered>
          <p className="text-body font-medium text-fg">Find simulators</p>
          <p className="max-w-xs text-label text-fg-muted">
            Scuttle starts the device hub and lists your simulators and emulators. The first run
            installs expo-device-hub.
          </p>
          <Button
            variant="primary"
            size="md"
            disabled={ops.pending !== null}
            onClick={() => void ops.list()}
          >
            {ops.pending === "list" ? (
              <DotSpinner variant="working" label="Finding devices" />
            ) : (
              "Find devices"
            )}
          </Button>
        </Centered>
      );
    }
    if (selected === null || !selected.booted) {
      return (
        <DeviceList
          devices={devices}
          booting={ops.pending === "boot"}
          onBoot={(d) => void boot(d)}
        />
      );
    }
    if (dock.floating) {
      return (
        <Centered>
          <p className="text-body font-medium text-fg">{selected.name} is floating over the chat</p>
          <Button variant="secondary" size="md" onClick={dock.dock}>
            Dock to panel
          </Button>
        </Centered>
      );
    }
    return (
      <LiveSimulator
        key={`${selected.hostId}:${selected.id}`}
        device={selected}
        mode="docked"
        onFloatOrDock={() => {
          dock.select(refOf(selected));
          dock.float();
        }}
        onPowerOff={() => void powerOff(selected)}
      />
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-simulator-workspace="">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        {devices.length > 0 && (
          <DevicePicker
            devices={devices}
            selected={selected}
            onSelect={(d) => dock.select(refOf(d))}
          />
        )}
        {selected !== null && (
          <span className="flex min-w-0 items-center gap-1.5 truncate text-meta text-fg-muted">
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                selected.booted ? "bg-success" : "bg-fg-faint/60",
              )}
            />
            {selected.hostLabel} · {selected.booted ? "Booted" : "Shut down"}
          </span>
        )}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={ops.pending !== null || !usable}
          onClick={() => void ops.list()}
          aria-label="Refresh devices"
          tooltip="Refresh devices"
        >
          <Icon icon={RefreshIcon} />
        </Button>
        {selected !== null &&
          (selected.booted ? (
            <Button
              variant="outline"
              size="sm"
              disabled={ops.pending !== null}
              onClick={() => void powerOff(selected)}
            >
              <Icon icon={PowerIcon} />
              Shut down
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              disabled={ops.pending !== null}
              onClick={() => void boot(selected)}
            >
              {ops.pending === "boot" ? <DotSpinner variant="working" label="Booting" /> : "Boot"}
            </Button>
          ))}
      </header>
      {ops.error !== null && (
        <p role="alert" className="border-b border-line px-3 py-2 text-meta text-danger">
          {ops.error}
        </p>
      )}
      <HostNotices hosts={hosts} />
      {body()}
    </div>
  );
}
