import type {
  DesktopBackgroundServiceState,
  DesktopBackgroundServiceStatus,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Switch } from "@/components/ui/Switch.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";

const labels: Record<DesktopBackgroundServiceStatus, string> = {
  running: "Running",
  stopped: "Stopped",
  "not-installed": "Not installed",
  unsupported: "Unavailable",
};

const title = "Keep this machine online";
const message = (error: unknown) => {
  if (typeof error === "string") return error;
  return error instanceof Error
    ? error.message
    : "Could not reach the background service. Reopen Scuttle and try again.";
};

export function BackgroundServiceRow({ compact = false }: { readonly compact?: boolean }) {
  const bridge = getDesktopBridge();
  const [state, setState] = useState<DesktopBackgroundServiceState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge?.getBackgroundServiceState) return;
    let pending = true;
    const unsubscribe = bridge.onBackgroundServiceStateChange?.((next) => {
      pending = false;
      setError(null);
      setState(next);
    });
    void bridge.getBackgroundServiceState().then(
      (next) => {
        if (pending) setState(next);
      },
      (cause: unknown) => {
        if (pending) setError(message(cause));
      },
    );

    return () => {
      pending = false;
      unsubscribe?.();
    };
  }, [bridge]);

  const write = bridge?.setBackgroundServiceEnabled;
  if (!bridge?.getBackgroundServiceState || !write) return null;

  const change = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setState(await write(enabled));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };

  const issue = error ?? state?.error;
  const status = state ? labels[state.status] : error ? "Unavailable" : "Checking…";
  const row = (
    <SettingsRow
      title={title}
      description={
        <>
          {state?.supported !== false && (
            <p>
              {compact
                ? "Keep Scuttle Connect available after you quit the app."
                : "A background service keeps Scuttle Connect available after you quit the app. It starts again when you sign in after a restart."}
            </p>
          )}
          {state?.reason && <p>{state.reason}</p>}
          {issue && (
            <p role="alert" className="mt-1 wrap-anywhere text-danger">
              {issue}
            </p>
          )}
        </>
      }
      control={
        <div className="flex items-center gap-3">
          <span
            role="status"
            className="inline-flex items-center gap-2 text-label text-fg-secondary"
          >
            <span
              className={
                state?.status === "running"
                  ? "size-2 rounded-full bg-success"
                  : "size-2 rounded-full bg-fg-faint"
              }
            />
            {busy ? "Switching…" : status}
          </span>
          <Switch
            aria-label={title}
            disabled={busy || !state?.supported}
            checked={state?.enabled ?? false}
            onCheckedChange={(enabled) => void change(enabled)}
          />
        </div>
      }
    />
  );

  return compact ? <SettingsGroup title="This machine">{row}</SettingsGroup> : row;
}
