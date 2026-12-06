import { isIP } from "node:net";

export interface RequestContext {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  /** Rate-limit key only; held in memory, never stored or logged. */
  readonly clientIp: string;
  /** True when the TCP peer is loopback and no proxy forwarded the request. */
  readonly isLocal: boolean;
}

const isLoopback = (ip: string | null): boolean =>
  ip !== null && (ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127."));

const PROXY_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip"];

/**
 * With a trusted proxy the client is the last `X-Forwarded-For` hop, the one the proxy itself
 * appended; earlier hops are whatever the client claimed. A request that passed through any
 * proxy is never local, even when the proxy connects over loopback.
 */
export const clientAddress = (
  request: Request,
  socketIp: string | null,
  trustProxy: boolean,
): { readonly clientIp: string; readonly isLocal: boolean } => {
  const proxied = PROXY_HEADERS.some((name) => request.headers.has(name));
  const forwarded = trustProxy ? request.headers.get("x-forwarded-for") : null;
  const lastHop = forwarded?.split(",").at(-1)?.trim() ?? "";
  const forwardedIp = isIP(lastHop) ? lastHop : null;
  const clientIp = forwarded === null ? socketIp : forwardedIp;

  return { clientIp: clientIp ?? "unknown", isLocal: !proxied && isLoopback(socketIp) };
};
