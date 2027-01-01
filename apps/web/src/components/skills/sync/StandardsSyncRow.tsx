import type { HarnessSyncState } from "@scuttle/contracts";
import { useState } from "react";
import { SettingsRow } from "@/components/settings/primitives.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Switch } from "@/components/ui/Switch.tsx";

interface StandardsSyncRowProps {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly harnesses: ReadonlyArray<HarnessSyncState>;
  readonly onEnabledChange: (enabled: boolean) => Promise<boolean>;
}

/** Turning this on edits files outside Scuttle, so it names them and asks first. */
export function StandardsSyncRow({
  enabled,
  busy,
  harnesses,
  onEnabledChange,
}: StandardsSyncRowProps) {
  const [confirming, setConfirming] = useState(false);
  const files = harnesses.flatMap(({ status, standards }) =>
    status === "not-installed" || standards.kind === "unsupported" ? [] : [standards.path],
  );

  return (
    <>
      <SettingsRow
        title="Sync instructions to harnesses"
        control={
          <Switch
            checked={enabled}
            disabled={busy}
            aria-label="Sync instructions to harnesses"
            onCheckedChange={(next) => {
              if (next) setConfirming(true);
              else void onEnabledChange(false);
            }}
          />
        }
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        tone="primary"
        title="Sync instructions to harnesses?"
        description="Scuttle adds one marked block to each file and keeps it up to date. Your own text and astack blocks stay as they are."
        confirmLabel="Turn on"
        busy={busy}
        onConfirm={async () => {
          const saved = await onEnabledChange(true);
          if (!saved) throw new Error("The setting was not saved.");
        }}
      >
        <ul className="mt-1 space-y-1 text-label text-fg-secondary">
          {files.map((file) => (
            <li key={file} className="break-all">
              {file}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </>
  );
}
