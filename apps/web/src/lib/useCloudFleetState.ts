import { createScuttleCloudFleetApi, resourceValue } from "@scuttle/client-runtime";
import type {
  SwapCloudEnvironmentRequest,
  UpdateCloudAgentRequest,
  UpdateCloudThreadRequest,
} from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { signedInUser, useCloudAccount } from "./cloudAccount.ts";
import { resolveDesktopServerUrl } from "./desktopBridge.ts";
import { ignoreMissing } from "./ignoreMissing.ts";
import { createResourceCache, useResource } from "./resourceCache.ts";

const api = async () => createScuttleCloudFleetApi(await resolveDesktopServerUrl());

const createFleetCache = () =>
  createResourceCache({
    fetch: async () => {
      const client = await api();
      const [agents, threads] = await Promise.allSettled([
        client.listCloudAgents(),
        client.listCloudThreads(),
      ]);

      return {
        cloudAgents:
          agents.status === "fulfilled" ? agents.value.agents.filter((a) => !a.deletedAt) : [],
        cloudThreads:
          threads.status === "fulfilled" ? threads.value.threads.filter((t) => !t.deletedAt) : [],
      };
    },
    describeError: () => "Couldn’t load the synced workspace.",
  });

export function useCloudFleetState() {
  const account = useCloudAccount();
  const userId = signedInUser(account)?.id ?? null;
  const [cache] = useState(createFleetCache);
  const state = useResource(cache, userId, { refreshMs: 30_000 });
  const snapshot = resourceValue(state);

  useEffect(() => {
    if (!userId) return;
    const refresh = () => {
      if (!document.hidden) cache.refreshIfStale(userId, 30_000);
    };
    window.addEventListener("focus", refresh);

    return () => {
      window.removeEventListener("focus", refresh);
      cache.evict(userId);
    };
  }, [cache, userId]);

  const refreshCloudFleet = () => {
    if (!userId) return;
    cache.invalidate(userId);
    cache.refresh(userId);
  };

  const signedInClient = () => {
    if (!userId) throw new Error("Sign in to Scuttle Connect to access this workspace.");

    return api();
  };

  return {
    userId,
    accountLoading: account.kind === "loading",
    loading:
      account.kind === "loading" ||
      (userId !== null && (state.kind === "idle" || state.kind === "loading")),
    cloudAgents: snapshot?.cloudAgents ?? [],
    cloudThreads: snapshot?.cloudThreads ?? [],
    refreshCloudFleet,
    async updateCloudThread(id: string, input: UpdateCloudThreadRequest) {
      const client = await signedInClient();
      const saved = await client.updateCloudThread(id, input);
      refreshCloudFleet();

      return saved;
    },
    async deleteCloudThread(id: string) {
      const client = await signedInClient();
      await client.deleteCloudThread(id);
      refreshCloudFleet();
    },
    async updateCloudAgent(id: string, input: UpdateCloudAgentRequest) {
      const client = await signedInClient();
      const saved = await client.updateCloudAgent(id, input);
      refreshCloudFleet();

      return saved;
    },
    async deleteCloudAgent(id: string) {
      const client = await signedInClient();
      await ignoreMissing(client.deleteCloudAgent(id));
      refreshCloudFleet();
    },
    async moveCloudAgentEnvironment(id: string, input: SwapCloudEnvironmentRequest) {
      const client = await signedInClient();
      const saved = await client.swapAgentEnvironment(id, input);
      refreshCloudFleet();

      return saved;
    },
    async moveCloudThreadEnvironment(id: string, input: SwapCloudEnvironmentRequest) {
      const client = await signedInClient();
      const saved = await client.swapThreadEnvironment(id, input);
      refreshCloudFleet();

      return saved;
    },
    async getCloudThreadDetail(id: string) {
      const client = await signedInClient();
      return client.getCloudThreadDetail(id);
    },
  };
}
