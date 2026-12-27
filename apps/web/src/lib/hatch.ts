import { createScuttleHatchApi, describeApiError, resourceValue } from "@scuttle/client-runtime";
import type { HatchSizeList, HatchStatus } from "@scuttle/contracts";
import { useEffect } from "react";
import { resolveDesktopServerUrl } from "./desktopBridge.ts";
import { memoizeUntilRejected } from "./memoizeUntilRejected.ts";
import { createResourceCache, pollWhileVisible, useResource } from "./resourceCache.ts";

const KEY = "hatch";
const PENDING_REFRESH_MS = 2_000;

export const getHatchApi = memoizeUntilRejected(() =>
  resolveDesktopServerUrl().then(createScuttleHatchApi),
);

const statusCache = createResourceCache<HatchStatus>({
  fetch: async () => (await getHatchApi()).status(),
  describeError: (error) => describeApiError(error, "Couldn’t load the hatch connection."),
});

const sizeCache = createResourceCache<HatchSizeList>({
  fetch: async () => (await getHatchApi()).sizes(),
  describeError: (error) => describeApiError(error, "Couldn’t load the machine sizes."),
});

export const refreshHatch = () => {
  statusCache.invalidate(KEY);
  statusCache.refresh(KEY);
};

export const resetHatchCache = () => {
  statusCache.evict(KEY);
  sizeCache.evict(KEY);
};

/** Also finds out whether hatch still accepts the connection, so the status is read again after. */
export const useHatchSizes = () => {
  const load = useResource(sizeCache, KEY);
  const failed = load.kind === "failed";

  useEffect(() => {
    if (failed) refreshHatch();
  }, [failed]);

  return load;
};

export const isCreatingMachine = (status: HatchStatus | undefined) =>
  status?.kind === "connected" && status.machine?.kind === "creating";

export function useHatchStatus() {
  const load = useResource(statusCache, KEY);
  const status = resourceValue(load);
  const pending = status?.kind === "approving" || isCreatingMachine(status);

  useEffect(() => {
    if (!pending) return;
    return pollWhileVisible(
      () => statusCache.refresh(KEY),
      PENDING_REFRESH_MS,
      () => statusCache.refreshIfStale(KEY, PENDING_REFRESH_MS),
    );
  }, [pending]);

  return load;
}
