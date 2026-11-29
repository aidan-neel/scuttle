import { useEffect, useState } from "react";
import { SKULLET_FAST_LOAD_MS } from "./skeletonLayout.ts";

/** True once a load outlasts the fast threshold, so quick loads never mount a placeholder. */
export function useSlowLoading(loading: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SKULLET_FAST_LOAD_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading]);
  return loading && slow;
}
