import { lookup } from "node:dns/promises";
import { isIPv4 } from "node:net";
import { isLanIpv4, isReachabilityUrl, isTailscaleIpv4 } from "../../../cloud/reachability.ts";

export type ResolveAddresses = (host: string) => Promise<ReadonlyArray<string>>;

const resolveHost: ResolveAddresses = async (host) =>
  (await lookup(host, { all: true })).map(({ address }) => address);

const allowed = (ip: string) => isTailscaleIpv4(ip) || isLanIpv4(ip);

export type Endpoint = {
  readonly baseUrl: string;
  readonly authority?: { readonly host: string; readonly hostname: string };
};

export const resolveDirect = async (
  value: string,
  resolveAddresses: ResolveAddresses = resolveHost,
): Promise<Endpoint | null> => {
  if (value.length > 300 || !isReachabilityUrl(value) || /[?#]/.test(value)) return null;

  const url = new URL(value);
  const { host, hostname, protocol } = url;
  if (isIPv4(hostname)) return allowed(hostname) ? { baseUrl: value } : null;
  if (hostname.startsWith("[") || protocol !== "https:") return null;

  const addresses = await resolveAddresses(hostname).catch(() => []);
  const [first] = addresses;
  if (!first || !addresses.every(allowed)) return null;

  // Pin the checked address across the probe and subsequent connection to avoid a second DNS lookup.
  url.hostname = first;

  return { baseUrl: url.href.replace(/\/+$/, ""), authority: { host, hostname } };
};

export const reachabilityGuard = async (value: string, resolveAddresses?: ResolveAddresses) =>
  (await resolveDirect(value, resolveAddresses)) !== null;

export const directOptions = ({ authority }: Endpoint, headers = new Headers()) => {
  if (!authority) return { headers };

  headers.set("host", authority.host);

  return { headers, tls: { serverName: authority.hostname } };
};
