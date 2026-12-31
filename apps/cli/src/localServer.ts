import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { LOGIN_CODE_PATH, loginUrl, readServerToken } from "@scuttle/server/serverToken";

import { isLoopback } from "./commands/serve.ts";
import type { CliDeps } from "./deps.ts";
import { runningServers } from "./mcpDiscovery.ts";

const decodeLoginCode = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

/** Loopback addresses all name this machine, so only their ports have to match. */
function isSameServer(a: string, b: string): boolean {
  const [left, right] = [URL.parse(a), URL.parse(b)];

  if (left === null || right === null || left.port !== right.port) return false;

  return (
    left.hostname === right.hostname || [left, right].every((url) => isLoopback(bareHost(url)))
  );
}

const bareHost = (url: URL): string => url.hostname.replace(/^\[|\]$/g, "");

/** The token of the server at `localUrl`, read fresh because it changes on every start. */
export function findServerToken(deps: CliDeps, localUrl: string): string | null {
  const server = runningServers(deps).find(({ discovery }) =>
    isSameServer(discovery.url, localUrl),
  );

  return server === undefined ? null : readServerToken(server.dataDir);
}

export function authHeaders(deps: CliDeps, localUrl: string): Record<string, string> {
  const token = findServerToken(deps, localUrl);

  return token === null ? {} : { authorization: `Bearer ${token}` };
}

/** A link that signs one browser in. It carries a short-lived code, so it is safe to pass to one. */
export async function signInLink(
  deps: CliDeps,
  baseUrl: string,
  token: string,
): Promise<string | null> {
  try {
    const response = await deps.fetch(`${baseUrl}${LOGIN_CODE_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(5000)]),
    });
    const answer = decodeLoginCode(await response.json());

    return response.ok && Option.isSome(answer) ? loginUrl(baseUrl, answer.value.code) : null;
  } catch {
    return null;
  }
}
