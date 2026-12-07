import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { refreshDeviceState, useDeviceState } from "@/lib/device/deviceState.ts";
import { SimulatorSetupView } from "./SimulatorSetupView.tsx";
import { SimulatorWorkspace } from "./SimulatorWorkspace.tsx";

export function SimulatorSurface() {
  const load = useDeviceState();

  if (load.kind === "loading") {
    return (
      <div className="m-auto">
        <DotSpinner variant="working" label="Reading device settings" />
      </div>
    );
  }
  if (load.kind === "error") {
    return (
      <div className="m-auto flex max-w-xs flex-col items-center gap-3 px-6 text-center">
        <p className="text-label text-danger">{load.message}</p>
        <Button variant="outline" size="md" onClick={() => void refreshDeviceState()}>
          Try again
        </Button>
      </div>
    );
  }

  return load.state.settings.enabled ? (
    <SimulatorWorkspace state={load.state} />
  ) : (
    <SimulatorSetupView state={load.state} />
  );
}
