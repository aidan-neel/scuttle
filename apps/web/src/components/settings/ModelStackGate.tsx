import type { ReactNode } from "react";
import { Switch } from "@/components/ui/Switch.tsx";
import { SettingsHeader } from "./primitives.tsx";

export function ModelStackGate({
  enabled,
  onEnabledChange,
  error,
  children,
}: {
  readonly enabled: boolean;
  readonly onEnabledChange: (enabled: boolean) => void;
  readonly error: string | null;
  readonly children: ReactNode;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <SettingsHeader title="Model stack" />
          <div className="flex items-center gap-2 text-label text-fg-muted">
            {enabled ? "On" : "Off"}
            <Switch
              aria-label="Enable model stack"
              checked={enabled}
              onCheckedChange={onEnabledChange}
            />
          </div>
        </div>
        <p className="text-body text-fg-muted">
          {enabled
            ? "Workflows use these roles when delegating. Unassigned roles use the bot's model."
            : "When off, bots use their selected model for all workers. Your saved settings stay here."}
        </p>
      </div>

      {error && (
        <div className="rounded-control border border-danger/30 bg-danger/10 px-3 py-2 text-label text-danger">
          {error}
        </div>
      )}

      {enabled && children}
    </div>
  );
}
