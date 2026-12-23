import { describeApiError, type Resource, resourceValue } from "@scuttle/client-runtime";
import type { EnvironmentId, LinkedEnvironment } from "@scuttle/contracts";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import { useEffect } from "react";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { getSshEnvironmentApi } from "@/lib/sshEnvironments.ts";

export type LinkedEnvironments =
  | { readonly kind: "loading" }
  | { readonly kind: "signed-out" }
  | { readonly kind: "ready"; readonly environments: ReadonlyArray<LinkedEnvironment> }
  | { readonly kind: "error"; readonly message: string };

type LinkedSnapshot = Exclude<LinkedEnvironments, { readonly kind: "loading" | "error" }>;

const REFRESH_MS = 30_000;
const KEY = "linked";

const fetchConnectMachines = async (): Promise<LinkedSnapshot> => {
  const cloud = await getCloudApi();
  const status = await cloud.getStatus();
  if (status.account.kind === "signed-out") return { kind: "signed-out" };
  const { environments } = await cloud.listEnvironments();

  return { kind: "ready", environments };
};

const fetchSshHosts = async (): Promise<ReadonlyArray<LinkedEnvironment>> => {
  const api = await getSshEnvironmentApi();
  const { environments } = await api.list();

  return environments.map(({ environment }) => environment);
};

const linkedCache = createResourceCache<LinkedSnapshot>({
  fetch: async () => {
    const [connect, ssh] = await Promise.allSettled([fetchConnectMachines(), fetchSshHosts()]);
    const hosts = ssh.status === "fulfilled" ? ssh.value : [];
    if (hosts.length === 0) {
      if (connect.status === "rejected") throw connect.reason;
      return connect.value;
    }
    const machines =
      connect.status === "fulfilled" && connect.value.kind === "ready"
        ? connect.value.environments
        : [];

    return { kind: "ready", environments: [...machines, ...hosts] };
  },
  describeError: (error) => describeApiError(error, "Couldn’t load linked machines."),
});

const toLinked = (state: Resource<LinkedSnapshot>): LinkedEnvironments => {
  const value = resourceValue(state);
  if (value !== undefined) return value;

  return state.kind === "failed" ? { kind: "error", message: state.error } : { kind: "loading" };
};

let consumers = 0;
let ticker: ReturnType<typeof setInterval> | null = null;

const acquireTicker = () => {
  consumers += 1;
  ticker ??= setInterval(() => linkedCache.refresh(KEY), REFRESH_MS);

  return () => {
    consumers -= 1;
    if (consumers > 0 || ticker === null) return;
    clearInterval(ticker);
    ticker = null;
  };
};

/** Starts the linked-machine fetch before a picker opens, so its menu paints with data. */
export const warmLinkedEnvironments = () => linkedCache.refresh(KEY);

/**
 * Lists the SSH hosts and the machines linked to the Scuttle Connect account. The list is cached
 * across pickers and threads: a picker opens with the last list at once, refreshes it in the
 * background when `active` turns on, and every 30 seconds while it stays on. One timer serves every
 * active reader. A failed refresh keeps the last list.
 */
export function useLinkedEnvironments(
  active: boolean,
): readonly [LinkedEnvironments, retry: () => void] {
  const state = useResource(linkedCache, KEY, { enabled: active, staleMs: REFRESH_MS });

  useEffect(() => (active ? acquireTicker() : undefined), [active]);

  return [toLinked(state), () => linkedCache.refresh(KEY)];
}

export const linkedList = (state: LinkedEnvironments): ReadonlyArray<LinkedEnvironment> =>
  state.kind === "ready" ? state.environments : [];

export const findLinked = (
  state: LinkedEnvironments,
  id: EnvironmentId | null,
): LinkedEnvironment | undefined =>
  id === null ? undefined : linkedList(state).find((environment) => environment.id === id);

export const resetLinkedEnvironmentsCache = () => {
  linkedCache.evict(KEY);
};

/** Signing in comes first; once signed in, machines are linked from the Environments page. */
export const linkSettingsSection = (state: LinkedEnvironments) =>
  state.kind === "signed-out" ? "cloud" : "environments";
