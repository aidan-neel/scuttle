import type { ReactNode } from "react";
import { SettingsGroup, SwitchRow } from "./primitives.tsx";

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
      <SettingsGroup>
        <SwitchRow
          title="Enable model stack"
          description="Route delegated tasks to different models by size. When off, bots use their selected model for all workers."
          checked={enabled}
          onCheckedChange={onEnabledChange}
        />
      </SettingsGroup>

      {error && (
        <div className="rounded-control border border-danger/30 bg-danger/10 px-3 py-2 text-label text-danger">
          {error}
        </div>
      )}

      {enabled && children}
    </div>
  );
}
