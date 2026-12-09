import { describeApiError, type Resource, resourceValue } from "@scuttle/client-runtime";
import type { EnvironmentId, LinkedEnvironment } from "@scuttle/contracts";
import { getCloudApi } from "@/components/settings/cloudClient.ts";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";

export type LinkedEnvironments =
  | { readonly kind: "loading" }
  | { readonly kind: "signed-out" }
  | { readonly kind: "ready"; readonly environments: ReadonlyArray<LinkedEnvironment> }
  | { readonly kind: "error"; readonly message: string };

type LinkedSnapshot = Exclude<LinkedEnvironments, { readonly kind: "loading" | "error" }>;

const REFRESH_MS = 30_000;
const KEY = "linked";

const linkedCache = createResourceCache<LinkedSnapshot>({
  fetch: async () => {
    const cloud = await getCloudApi();
    const status = await cloud.getStatus();
    if (status.account.kind === "signed-out") return { kind: "signed-out" };
    const { environments } = await cloud.listEnvironments();

    return { kind: "ready", environments };
  },
  describeError: (error) => describeApiError(error, "Couldn’t load linked machines."),
});

const toLinked = (state: Resource<LinkedSnapshot>): LinkedEnvironments => {
  const value = resourceValue(state);
  if (value !== undefined) return value;

  return state.kind === "failed" ? { kind: "error", message: state.error } : { kind: "loading" };
};

/**
 * Lists the machines linked to the Scuttle Connect account. The list is cached across pickers and
 * threads: a picker opens with the last list at once, refreshes it in the background when `active`
 * turns on, and every 30 seconds while it stays on. A failed refresh keeps the last list.
 */
export function useLinkedEnvironments(
  active: boolean,
): readonly [LinkedEnvironments, retry: () => void] {
  const state = useResource(linkedCache, KEY, { enabled: active, refreshMs: REFRESH_MS });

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
