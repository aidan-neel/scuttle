import { createScuttleCloudApi, type ScuttleCloudApi } from "@scuttle/client-runtime";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";

let pending: Promise<ScuttleCloudApi> | null = null;

export const getCloudApi = (): Promise<ScuttleCloudApi> => {
  pending ??= resolveDesktopServerUrl().then(createScuttleCloudApi);
  return pending;
};
