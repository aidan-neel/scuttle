import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import type { DesktopBackendMode, DesktopInfo, DesktopRuntimeState } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Skeleton } from "skullet/react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useServerConnection } from "@/lib/useServerConnection.ts";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace.tsx";
import { LimitsGroup } from "./LimitsGroup.tsx";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { ServerStatusSkeleton } from "./SettingsSkeletons.tsx";

const PLATFORM_LABELS: Record<string, string> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
};

const formatPlatform = (platform: string | undefined, wslDistro?: string): string | null => {
  if (wslDistro) return `WSL (${wslDistro})`;
  if (!platform) return null;
  return PLATFORM_LABELS[platform] ?? platform;
};

const formatUptime = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "Under a minute";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  return [days > 0 ? `${days}d` : "", hours > 0 ? `${hours}h` : "", `${mins}m`]
    .filter((part) => part.length > 0)
    .join(" ");
};

function Value({ children, mono }: { readonly children: string; readonly mono?: boolean }) {
  return (
    <span className={cn("text-label text-fg-secondary", mono === true && "font-mono")}>
      {children}
    </span>
  );
}

function Indicator({
  tone,
  label,
}: {
  readonly tone: "ok" | "bad" | "idle";
  readonly label: string;
}) {
  return (
    <span className="inline-flex items-center gap-2 text-label text-fg-secondary">
      <span
        className={cn(
          "size-2 rounded-full",
          tone === "ok" ? "bg-success" : tone === "bad" ? "bg-danger" : "bg-fg-faint",
        )}
      />
      {label}
    </span>
  );
}

function useDesktopInfo(): DesktopInfo | null {
  const [info, setInfo] = useState<DesktopInfo | null>(() => getDesktopBridge()?.info ?? null);
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge === null) return;
    let active = true;
    void bridge.getDesktopInfo().then((next) => {
      if (active) setInfo(next);
    });
    return () => {
      active = false;
    };
  }, []);
  return info;
}

function useDesktopRuntimeState(): DesktopRuntimeState | null {
  const [state, setState] = useState<DesktopRuntimeState | null>(null);
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge === null) return;
    let active = true;
    const unsubscribe = bridge.onRuntimeStateChange?.((next) => {
      if (active) setState(next);
    });
    void bridge.getRuntimeState?.().then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  return state;
}

function ServerStatus() {
  const connection = useServerConnection();
  const loading = connection.kind === "idle" || connection.kind === "connecting";
  const serverEnv =
    connection.kind === "connected"
      ? formatPlatform(connection.health.platform, connection.health.wslDistro)
      : null;

  return (
    <Skeleton loading={loading} id="settings-server-status" label="Connecting to local server">
      {loading ? (
        <ServerStatusSkeleton />
      ) : connection.kind === "disconnected" ? (
        <SettingsRow
          title="Connection"
          description="Server unreachable. Restart Scuttle, then re-check."
          control={<Indicator tone="bad" label="Unreachable" />}
        />
      ) : (
        <div className="divide-y divide-line">
          <SettingsRow title="Connection" control={<Indicator tone="ok" label="Connected" />} />
          {serverEnv !== null && <SettingsRow title="Host" control={<Value>{serverEnv}</Value>} />}
          <SettingsRow
            title="Server version"
            control={<Value mono>{connection.health.version}</Value>}
          />
          <SettingsRow
            title="Uptime"
            control={<Value>{formatUptime(connection.health.uptimeMs)}</Value>}
          />
          <SettingsRow
            title="Database"
            control={
              <Indicator
                tone={connection.health.databaseReady ? "ok" : "bad"}
                label={connection.health.databaseReady ? "Ready" : "Not ready"}
              />
            }
          />
        </div>
      )}
    </Skeleton>
  );
}

function WindowsBackendGroup({ runtime }: { readonly runtime: DesktopRuntimeState }) {
  const bridge = getDesktopBridge();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const switching = busy || runtime.switching;

  const modeOptions: ReadonlyArray<PickerOption<DesktopBackendMode>> = runtime.wslAvailable
    ? [
        { value: "wsl", label: "WSL" },
        { value: "local", label: "Windows" },
      ]
    : [{ value: "local", label: "Windows" }];

  const distroOptions: ReadonlyArray<PickerOption<string>> = runtime.availableDistros.map((d) => ({
    value: d.name,
    label: d.isDefault ? `${d.name} (default)` : d.name,
  }));

  const activeDistro =
    runtime.preferredWslDistro ??
    runtime.activeWslDistro ??
    runtime.availableDistros.find((d) => d.isDefault)?.name ??
    runtime.availableDistros[0]?.name ??
    "";

  const apply = async (next: {
    readonly mode: DesktopBackendMode;
    readonly wslDistro?: string | null;
  }) => {
    if (!bridge?.setRuntimePreference || switching) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await bridge.setRuntimePreference(next);
      if (updated.error) setError(updated.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch backend.");
    } finally {
      setBusy(false);
    }
  };

  const displayError = error ?? runtime.error;

  return (
    <SettingsGroup title="Backend">
      <SettingsRow
        title="Execution environment"
        description={!runtime.wslAvailable ? "No WSL distribution found." : undefined}
        control={
          <div className="flex items-center gap-2">
            {switching && <DotSpinner variant="working" label="Switching backend" />}
            <Picker
              label="Execution environment"
              value={runtime.mode}
              options={modeOptions}
              disabled={switching || !runtime.wslAvailable}
              onValueChange={(mode) =>
                void apply({
                  mode,
                  ...(mode === "wsl" && activeDistro ? { wslDistro: activeDistro } : {}),
                })
              }
            />
          </div>
        }
      />
      {runtime.wslAvailable && runtime.mode === "wsl" && distroOptions.length > 0 && (
        <SettingsRow
          title="WSL distribution"
          control={
            <Picker
              label="WSL distribution"
              value={activeDistro}
              options={distroOptions}
              disabled={switching}
              onValueChange={(wslDistro) => void apply({ mode: "wsl", wslDistro })}
            />
          }
        />
      )}
      {displayError !== null && (
        <p role="alert" className="px-4 py-2.5 text-label text-danger">
          {displayError}
        </p>
      )}
    </SettingsGroup>
  );
}

export function EnvironmentSection() {
  const desktop = useDesktopInfo();
  const runtimeState = useDesktopRuntimeState();
  const isDesktop = getDesktopBridge() !== null;
  const { providers } = useWorkspace();
  const connection = useServerConnection();
  const limits = connection.kind === "connected" ? connection.health.limits : undefined;
  const [probe, setProbe] = useState(0);
  const enabled = providers.filter((p) => p.enabled);
  const ready = enabled.filter((p) => p.status === "ready");
  const showWindowsBackend =
    desktop?.platform === "win32" &&
    runtimeState !== null &&
    getDesktopBridge()?.setRuntimePreference !== undefined;

  return (
    <>
      <SettingsGroup title="App">
        <SettingsRow
          title="Runtime"
          control={<Value>{isDesktop ? "Desktop app" : "Web browser"}</Value>}
        />
        {desktop !== null && (
          <>
            <SettingsRow
              title="Platform"
              control={<Value>{PLATFORM_LABELS[desktop.platform] ?? desktop.platform}</Value>}
            />
            <SettingsRow title="App version" control={<Value mono>{desktop.appVersion}</Value>} />
          </>
        )}
        <SettingsRow
          title="Agent harnesses"
          control={<Value>{`${ready.length} of ${enabled.length} ready`}</Value>}
        />
      </SettingsGroup>
      {showWindowsBackend && <WindowsBackendGroup runtime={runtimeState} />}
      <SettingsGroup
        title="Local server"
        action={
          <Button variant="ghost" size="sm" onClick={() => setProbe((n) => n + 1)}>
            <Icon icon={RefreshIcon} />
            Re-check
          </Button>
        }
      >
        <ServerStatus key={probe} />
      </SettingsGroup>
      {limits !== undefined && <LimitsGroup limits={limits} />}
    </>
  );
}
