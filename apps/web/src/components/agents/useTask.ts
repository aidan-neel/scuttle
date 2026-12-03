import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";

export function useTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(describeApiError(cause, fallback));
    }
    setBusy(false);
  };

  return { busy, error, run };
}
