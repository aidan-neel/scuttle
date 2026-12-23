import {
  createScuttleSshEnvironmentApi,
  describeApiError,
  type Resource,
  resourceValue,
} from "@scuttle/client-runtime";
import type { SshConfigHostList, SshEnvironmentList } from "@scuttle/contracts";
import { useEffect } from "react";
import { resolveDesktopServerUrl } from "./desktopBridge.ts";
import { memoizeUntilRejected } from "./memoizeUntilRejected.ts";
import { createResourceCache, pollWhileVisible, useResource } from "./resourceCache.ts";

const KEY = "ssh";
const REFRESH_MS = 30_000;
const CONNECTING_REFRESH_MS = 2_000;

export const getSshEnvironmentApi = memoizeUntilRejected(() =>
  resolveDesktopServerUrl().then(createScuttleSshEnvironmentApi),
);

const sshCache = createResourceCache<SshEnvironmentList>({
  fetch: async () => (await getSshEnvironmentApi()).list(),
  describeError: (error) => describeApiError(error, "Couldn’t load SSH hosts."),
});

const configHostCache = createResourceCache<SshConfigHostList>({
  fetch: async () => (await getSshEnvironmentApi()).configHosts(),
  describeError: (error) => describeApiError(error, "Couldn’t read the SSH config."),
});

/** Follows a change with a fresh read, including when a read is already in flight. */
export const refreshSshEnvironments = () => {
  configHostCache.evict(KEY);
  sshCache.invalidate(KEY);
  sshCache.refresh(KEY);
};

export const resetSshEnvironmentsCache = () => {
  sshCache.evict(KEY);
  configHostCache.evict(KEY);
};

/** Reads the SSH config again each time a form opens, so new entries show up. */
export const useSshConfigHosts = (): Resource<SshConfigHostList> =>
  useResource(configHostCache, KEY);

export function useSshEnvironments(): Resource<SshEnvironmentList> {
  const state = useResource(sshCache, KEY, { refreshMs: REFRESH_MS });
  const connecting =
    resourceValue(state)?.environments.some((host) => host.state.kind === "connecting") === true;

  useEffect(() => {
    if (!connecting) return;
    return pollWhileVisible(
      () => sshCache.refresh(KEY),
      CONNECTING_REFRESH_MS,
      () => sshCache.refreshIfStale(KEY, CONNECTING_REFRESH_MS),
    );
  }, [connecting]);

  return state;
}
