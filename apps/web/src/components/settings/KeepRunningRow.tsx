import type { DesktopPlatform } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { SwitchRow } from "./primitives.tsx";

const TITLE = "Keep Scuttleheads running when the window closes";

export const keepRunningDescription = (platform: DesktopPlatform | undefined): string =>
  platform === "darwin"
    ? "Closing the window leaves Scuttle in the menu bar so Scuttleheads keep working. Quit from the menu bar or press Cmd+Q to stop everything."
    : "Closing the window leaves Scuttle in the tray so Scuttleheads keep working. Quit from the tray or press Alt+F4 to stop everything.";

export function KeepRunningRow({ platform }: { readonly platform: DesktopPlatform | undefined }) {
  const bridge = getDesktopBridge();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const read = getDesktopBridge()?.getKeepRunningInBackground;
    if (read === undefined) return;
    let active = true;
    void read().then(
      (next) => {
        if (active) setEnabled(next);
      },
      () => {
        if (active) setEnabled(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const write = bridge?.setKeepRunningInBackground;
  if (bridge?.getKeepRunningInBackground === undefined || write === undefined) return null;

  const change = async (next: boolean) => {
    setEnabled(next);
    setError(null);
    try {
      setEnabled(await write(next));
    } catch (err) {
      setEnabled(!next);
      setError(typeof err === "string" ? err : "Could not save this setting. Try again.");
    }
  };

  return (
    <>
      <SwitchRow
        title={TITLE}
        description={keepRunningDescription(platform)}
        checked={enabled ?? true}
        disabled={enabled === null}
        onCheckedChange={(next) => void change(next)}
      />
      {error !== null && (
        <p role="alert" className="px-4 py-2.5 text-label text-danger">
          {error}
        </p>
      )}
    </>
  );
}
