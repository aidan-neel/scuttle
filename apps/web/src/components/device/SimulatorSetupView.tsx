import { Check as CheckIcon, Mobile as MobileIcon, X as XIcon } from "@mynaui/icons-react";
import type { DeviceServiceState, DevicePlatformAvailability } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { deviceApi } from "@/lib/device/deviceApi.ts";
import { applyDeviceState } from "@/lib/device/deviceState.ts";
import { cn } from "@/lib/utils";

const PLATFORM_NAME = { ios: "iOS Simulator", android: "Android Emulator" } as const;

function PlatformRow({ entry }: { readonly entry: DevicePlatformAvailability }) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      <span
        className={cn(
          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full",
          entry.available ? "bg-success/15 text-success" : "bg-fg/8 text-fg-muted",
        )}
      >
        <Icon icon={entry.available ? CheckIcon : XIcon} className="size-2.5" />
      </span>
      <div className="min-w-0">
        <p className="text-label text-fg">{PLATFORM_NAME[entry.platform]}</p>
        <p className="text-meta text-fg-muted">
          {entry.available ? "Ready on this computer" : entry.reason}
        </p>
      </div>
    </li>
  );
}

/** First-use gate: explains what turning devices on does. Reading it starts nothing. */
export function SimulatorSetupView({ state }: { readonly state: DeviceServiceState }) {
  const [enabling, setEnabling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const local = state.hosts.find((host) => host.kind === "local");
  const sshCount = state.settings.sshHosts.length;

  const enable = async () => {
    setEnabling(true);
    setError(null);
    try {
      applyDeviceState(await deviceApi.updateSettings({ enabled: true }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not turn on simulators.");
    } finally {
      setEnabling(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <section
        aria-labelledby="simulator-setup-title"
        className="w-full max-w-sm space-y-4 rounded-card bg-panel p-5 shadow-raised"
      >
        <div className="space-y-1.5">
          <span className="grid size-8 place-items-center rounded-control bg-fg/6 text-fg-secondary">
            <Icon icon={MobileIcon} className="size-4" />
          </span>
          <h2 id="simulator-setup-title" className="pt-1 text-title font-medium text-fg">
            Run simulators beside the chat
          </h2>
          <p className="text-label text-fg-muted">
            Watch and drive iOS Simulators and Android Emulators live, on this computer or on a Mac
            over SSH. Nothing downloads or starts until you open a device.
          </p>
        </div>
        {local !== undefined && (
          <ul className="divide-y divide-line border-y border-line">
            {local.platforms.map((entry) => (
              <PlatformRow key={entry.platform} entry={entry} />
            ))}
          </ul>
        )}
        <p className="text-meta text-fg-muted">
          {sshCount === 0
            ? "No Mac connected over SSH yet."
            : `${sshCount} ${sshCount === 1 ? "Mac" : "Macs"} connected over SSH.`}
        </p>
        {error !== null && (
          <p role="alert" className="text-meta text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="md" disabled={enabling} onClick={() => void enable()}>
            {enabling ? <DotSpinner variant="working" label="Turning on" /> : "Enable Simulators"}
          </Button>
          <Link
            to="/settings/$section"
            params={{ section: "devices" }}
            tabIndex={0}
            className={buttonClass("outline", "md")}
          >
            Connect a Mac over SSH
          </Link>
        </div>
      </section>
    </div>
  );
}
