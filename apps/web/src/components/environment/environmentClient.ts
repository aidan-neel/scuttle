import { createScuttleEnvironmentApi, type ScuttleEnvironmentApi } from "@scuttle/client-runtime";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";

let pending: Promise<ScuttleEnvironmentApi> | null = null;

export const getEnvironmentApi = (): Promise<ScuttleEnvironmentApi> => {
  pending ??= resolveDesktopServerUrl()
    .then(createScuttleEnvironmentApi)
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending;
};
