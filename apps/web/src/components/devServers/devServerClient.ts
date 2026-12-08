import { createScuttleDevServerApi, type ScuttleDevServerApi } from "@scuttle/client-runtime";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";

let pending: Promise<ScuttleDevServerApi> | null = null;

export const getDevServerApi = (): Promise<ScuttleDevServerApi> => {
  pending ??= resolveDesktopServerUrl()
    .then(createScuttleDevServerApi)
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending;
};
