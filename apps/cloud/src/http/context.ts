import { isIP } from "node:net";

export interface RequestContext {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string>>;
  /** Rate-limit key only: an IPv4 address or an IPv6 /64. Held in memory, never stored or logged. */
  readonly clientIp: string;
  /** True when the TCP peer is loopback and no proxy forwarded the request. */
  readonly isLocal: boolean;
}

export interface ClientAddress {
  readonly clientIp: string;
  readonly isLocal: boolean;
  /** The request carried proxy headers; with `trustProxy` off they were ignored. */
  readonly proxied: boolean;
}

const isLoopback = (ip: string | null): boolean =>
  ip !== null && (ip === "::1" || ip.startsWith("127.") || ip.startsWith("::ffff:127."));

const PROXY_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip"];

/** Accepts `ip`, `v4:port`, `[v6]`, and `[v6]:port`, the forms proxies write into X-Forwarded-For. */
export const parseForwardedHop = (hop: string): string | null => {
  const value = hop.trim();
  if (isIP(value) !== 0) return value;

  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value)?.[1];
  if (bracketed !== undefined) return isIP(bracketed) === 6 ? bracketed : null;

  const host = /^([0-9.]+):\d{1,5}$/.exec(value)?.[1];

  return host !== undefined && isIP(host) === 4 ? host : null;
};

const dottedToHex = (_match: string, a: string, b: string, c: string, d: string) =>
  `${((Number(a) << 8) | Number(b)).toString(16)}:${((Number(c) << 8) | Number(d)).toString(16)}`;

const expandIpv6 = (ip: string): ReadonlyArray<number> => {
  const hexOnly = ip.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, dottedToHex);
  const [head = "", tail] = hexOnly.split("::");
  const toGroups = (part: string) => (part === "" ? [] : part.split(":"));
  const headGroups = toGroups(head);
  const tailGroups = toGroups(tail ?? "");
  const missing = 8 - headGroups.length - tailGroups.length;
  const groups =
    tail === undefined
      ? headGroups
      : [...headGroups, ...Array.from({ length: missing }, () => "0"), ...tailGroups];

  return groups.map((group) => Number.parseInt(group, 16));
};

/**
 * One IPv6 host usually owns a whole /64, so IPv6 clients share a key per /64. IPv4-mapped
 * addresses become plain IPv4 so dual-stack sockets don't fold every IPv4 client together.
 */
export const rateLimitKey = (ip: string): string => {
  const address = ip.split("%")[0] ?? ip;
  if (isIP(address) !== 6) return address;

  const groups = expandIpv6(address);
  const [high = 0, low = 0] = groups.slice(6);
  const isMapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (isMapped) return [high >> 8, high & 0xff, low >> 8, low & 0xff].join(".");

  const prefix = groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":");

  return `${prefix}::/64`;
};

/**
 * With a trusted proxy the client is the last `X-Forwarded-For` hop, the one the proxy itself
 * appended; earlier hops are whatever the client claimed. A request that passed through any
 * proxy is never local, even when the proxy connects over loopback.
 */
export const clientAddress = (
  request: Request,
  socketIp: string | null,
  trustProxy: boolean,
): ClientAddress => {
  const proxied = PROXY_HEADERS.some((name) => request.headers.has(name));
  const forwarded = trustProxy ? request.headers.get("x-forwarded-for") : null;
  const lastHop = forwarded?.split(",").at(-1) ?? "";
  const clientIp = forwarded === null ? socketIp : parseForwardedHop(lastHop);

  return {
    clientIp: clientIp === null ? "unknown" : rateLimitKey(clientIp),
    isLocal: !proxied && isLoopback(socketIp),
    proxied,
  };
};
