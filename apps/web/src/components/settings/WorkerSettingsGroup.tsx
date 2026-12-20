import { describeApiError } from "@scuttle/client-runtime";
import type { WorkerSettings } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { SettingsGroup, SettingsRow, TextField } from "./primitives.tsx";

export function WorkerSettingsGroup() {
  const [saved, setSaved] = useState<WorkerSettings | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void getPlatformApi()
      .then((api) => api.getWorkerSettings())
      .then(
        (value) => {
          if (active) setSaved(value);
        },
        (cause: unknown) => {
          if (active) setError(describeApiError(cause, "Could not load worker settings."));
        },
      );
    return () => {
      active = false;
    };
  }, []);
  const value = draft ?? String(saved?.maxWorkers ?? "");
  const limit = value.trim() === "" ? null : Number(value);
  const invalid = limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 1000);
  const changed = saved && saved.maxWorkers !== limit;
  const save = async () => {
    if (!changed || saving || invalid) return;
    setSaving(true);
    setError(null);
    try {
      setSaved(await (await getPlatformApi()).updateWorkerSettings(limit));
      setDraft(null);
    } catch (cause) {
      setError(describeApiError(cause, "Could not save worker limit."));
    } finally {
      setSaving(false);
    }
  };
  const automatic = saved?.automaticLimit ?? "off";
  return (
    <SettingsGroup
      title="Workers"
      action={
        changed && (
          <Button
            variant="primary"
            size="sm"
            disabled={saving || invalid}
            onClick={() => void save()}
          >
            Save
          </Button>
        )
      }
    >
      {saved && (
        <SettingsRow
          title="Max concurrent workers"
          description={
            invalid
              ? "Enter a whole number from 1 to 1000 or clear for automatic."
              : `Applies across all projects. Extra workers queue until capacity returns. This machine defaults to ${saved.defaultMaxWorkers}.` +
                (saved.defaultMaxWorkers !== saved.automaticLimit
                  ? ` Server override: ${automatic}.`
                  : "")
          }
          control={
            <div className="flex items-center gap-2">
              <TextField
                label="Max concurrent workers"
                value={value}
                onChange={setDraft}
                placeholder={`Auto (${automatic})`}
                className="sm:w-28"
                onEnter={() => void save()}
              />
              {value !== "" && (
                <Button variant="ghost" size="sm" disabled={saving} onClick={() => setDraft("")}>
                  Auto
                </Button>
              )}
            </div>
          }
        />
      )}
      {error && (
        <p role="alert" className="px-4 py-2 text-label text-danger">
          {error}
        </p>
      )}
    </SettingsGroup>
  );
}
