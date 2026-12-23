import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";

export function usePendingAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fallback: string, action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(describeApiError(cause, fallback));
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, run };
}
