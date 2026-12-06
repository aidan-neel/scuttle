import { useEffect, useState } from "react";

/**
 * Shows `value` at once when `holdMs` is 0. Otherwise the last shown value stays until `key` has
 * held for `holdMs`, so a state that comes and goes within that time never shows at all.
 */
export function useHeldValue<T>(value: T, key: string, holdMs: number): T {
  const [shown, setShown] = useState({ key, value });
  const [ready, setReady] = useState<string | null>(null);
  const settled = shown.key === key || holdMs === 0 || ready === key;
  if (settled && shown.key !== key) {
    setShown({ key, value });
    setReady(null);
  }

  useEffect(() => {
    if (holdMs === 0 || shown.key === key) return;
    const timer = setTimeout(() => setReady(key), holdMs);
    return () => clearTimeout(timer);
  }, [key, holdMs, shown.key]);

  return settled ? value : shown.value;
}
