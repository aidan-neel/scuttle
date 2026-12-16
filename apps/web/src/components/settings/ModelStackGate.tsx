import type { ReactNode } from "react";
import { Switch } from "@/components/ui/Switch.tsx";
import { SETTINGS_STACK, SettingsHeader } from "./primitives.tsx";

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
    <div className={SETTINGS_STACK}>
      <SettingsHeader
        title="Model stack"
        description={
          enabled
            ? "Medium, High, and Ultra tiers for delegated workers. Global changes sync across linked environments."
            : "When off, agents use their selected model for all workers. Your saved settings stay here."
        }
        action={
          <div className="flex items-center gap-2.5 text-label text-fg-muted">
            {enabled ? "On" : "Off"}
            <Switch
              aria-label="Enable model stack"
              checked={enabled}
              onCheckedChange={onEnabledChange}
            />
          </div>
        }
      />

      {error && (
        <div
          role="alert"
          className="-mt-3 rounded-control bg-danger/10 px-3 py-2 text-label text-danger shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-danger)_30%,transparent)]"
        >
          {error}
        </div>
      )}

      {enabled && children}
    </div>
  );
}
