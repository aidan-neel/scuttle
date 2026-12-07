import type { ProviderConfig, UsageLimitWindow } from "@scuttle/contracts";

export interface RateLimitObservation {
  readonly config: ProviderConfig;
  readonly windows: ReadonlyArray<UsageLimitWindow>;
}

type RateLimitListener = (observation: RateLimitObservation) => void;

const listeners = new Set<RateLimitListener>();

/** Adapters run outside Effect, so live rate-limit readings reach UsageLimitService through here. */
export const reportRateLimits = (
  config: ProviderConfig,
  windows: ReadonlyArray<UsageLimitWindow> | undefined,
): void => {
  if (windows === undefined || windows.length === 0) return;
  for (const listener of listeners) {
    try {
      listener({ config, windows });
    } catch {
      // A failing listener must not break the provider turn that reported the reading.
    }
  }
};

export const subscribeRateLimits = (listener: RateLimitListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
