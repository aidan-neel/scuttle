import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";
import { Switch } from "@/components/ui/Switch.tsx";
import { useModelStack, useModelStackStore } from "./modelStackStore.ts";

export function ModelStackSwitch() {
  const store = useModelStackStore();
  const state = useModelStack();
  const [error, setError] = useState<string | null>(null);
  if (state.kind !== "ready") return null;

  const change = (enabled: boolean) => {
    setError(null);
    void store
      .setEnabled(enabled)
      .catch((failure: unknown) =>
        setError(describeApiError(failure, "Could not change the model stack.")),
      );
  };

  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {error !== null && (
        <p role="alert" className="min-w-0 truncate text-label text-danger">
          {error}
        </p>
      )}
      <Switch
        aria-label="Enable model stack"
        checked={state.tiers.enabled}
        onCheckedChange={change}
      />
    </div>
  );
}
