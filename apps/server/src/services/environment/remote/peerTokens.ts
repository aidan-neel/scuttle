import type { EnvironmentId } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { parseToken } from "../../../auth/secretToken.ts";
import { PEER_TOKEN_PATH } from "../../../auth/serverToken.ts";
import type { CloudFetch } from "../../../cloud/cloudClient.ts";
import type { RemoteAccess } from "./remoteAccess.ts";

const FETCH_TIMEOUT_MS = 8_000;
const decodeAnswer = Schema.decodeUnknownOption(Schema.Struct({ token: Schema.String }));

/**
 * Server tokens of linked machines, needed to reach them without the relay. They are read through
 * the relay, which already vouches for this machine, and change each time a peer restarts.
 */
export const makePeerTokens = (options: {
  readonly access: RemoteAccess;
  readonly fetch: CloudFetch;
}) => {
  const { access, fetch } = options;
  const tokens = new Map<EnvironmentId, string>();
  const pending = new Set<EnvironmentId>();

  const read = async (id: EnvironmentId): Promise<string | null> => {
    const url = access.relayHttpBase(id) + PEER_TOKEN_PATH;
    const response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      headers: access.signRelayHeaders(url),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const answer = decodeAnswer(await response.json());
    return response.ok && answer._tag === "Some" ? parseToken(answer.value.token) : null;
  };

  return {
    get: (id: EnvironmentId): string | undefined => tokens.get(id),
    /** Replaces a missing or refused token in the background, so no request waits for it. */
    renew: (id: EnvironmentId, onReady: () => void): void => {
      tokens.delete(id);
      if (pending.has(id) || !access.hasSession()) return;
      pending.add(id);
      void read(id)
        .catch(() => null)
        .then((token) => {
          pending.delete(id);
          if (token === null) return;
          tokens.set(id, token);
          onReady();
        });
    },
  };
};
