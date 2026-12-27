import { hostname } from "node:os";
import { join } from "node:path";
import type { EnvironmentBinding, EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type { CloudFetch } from "../../../cloud/cloudClient.ts";
import { makeCloudSession } from "../../../cloud/cloudSession.ts";
import { type CloudStateStore, recordedPairing } from "../../../cloud/cloudStateStore.ts";
import { readMachineCreds } from "../../../cloud/machineCreds.ts";
import type { ServerConfigValues } from "../../../config.ts";

const environmentPath = (id: EnvironmentId) => `/v1/environments/${encodeURIComponent(id)}`;

export const makeRemoteAccess = (
  store: CloudStateStore["Service"],
  config: ServerConfigValues,
  credsPath?: string | null,
) => {
  const session = makeCloudSession(store, () => config.cloud.url);
  const cloudBaseUrl = () => config.cloud.url.replace(/\/+$/, "");
  const selfEnvironment = (): EnvironmentBinding | null => {
    const creds = readMachineCreds(credsPath ?? join(config.dataDir, "cloud.json"));
    if (creds) return { id: creds.environmentId, name: creds.environmentName };

    const paired = recordedPairing(config.dataDir)?.environmentId;
    return paired ? { id: paired, name: hostname().slice(0, 100) || paired } : null;
  };
  const selfEnvironmentId = (): EnvironmentId | null => selfEnvironment()?.id ?? null;

  const onSessionChange = (reset: () => void) => {
    let token = session.activeSession()?.token;

    return store.subscribe(() => {
      const next = session.activeSession()?.token;
      if (next === token) return;

      token = next;
      reset();
    });
  };

  const signRelayHeaders = (url: string, init?: RequestInit["headers"]) => {
    const headers = new Headers(init);
    headers.delete("authorization");
    const active = session.activeSession();
    if (active && new URL(url).origin === new URL(cloudBaseUrl()).origin) {
      headers.set("authorization", `Bearer ${active.token}`);
    }

    return headers;
  };

  const confirmSessionStillValid = Effect.fn("RemoteAccess.confirmSessionStillValid")(function* (
    fetchFn: CloudFetch,
  ) {
    const active = session.activeSession();
    if (!active) return false;

    const url = `${cloudBaseUrl()}/v1/auth/me`;
    const status = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await fetchFn(url, {
          method: "GET",
          redirect: "manual",
          headers: signRelayHeaders(url),
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        });
        void response.body?.cancel();

        return response.status;
      },
      catch: () => null,
    }).pipe(Effect.orElseSucceed(() => null));

    if (status !== 401) return true;

    yield* session.clearSession(active.token).pipe(Effect.ignore);

    return false;
  });

  return {
    selfEnvironment,
    selfEnvironmentId,
    cloudBaseUrl,
    signRelayHeaders,
    onSessionChange,
    confirmSessionStillValid,
    hasSession: () => session.activeSession() !== null,
    relayHttpBase: (id: EnvironmentId) => `${cloudBaseUrl()}${environmentPath(id)}/proxy`,
    relayWsTicketPath: (id: EnvironmentId) => `${environmentPath(id)}/ws-ticket`,
    relayWsUrl: (id: EnvironmentId, ticket: string) =>
      `${cloudBaseUrl().replace(/^http/, "ws")}${environmentPath(id)}/ws?ticket=${encodeURIComponent(ticket)}`,
  };
};

export type RemoteAccess = ReturnType<typeof makeRemoteAccess>;
