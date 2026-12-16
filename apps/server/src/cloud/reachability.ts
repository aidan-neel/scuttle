import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";

export const isReachabilityUrl = (value: string): boolean => {
  if (!/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value) || /[\s\p{Cc}\\]/u.test(value)) return false;

  const url = URL.parse(value);

  return url !== null && !url.username && !url.password;
};

const addresses = () =>
  Object.values(networkInterfaces()).flatMap((group) =>
    (group ?? [])
      .filter((entry) => entry.family === "IPv4" && !entry.internal)
      .map((entry) => entry.address),
  );

export const isTailscaleIpv4 = (ip: string) =>
  isIPv4(ip) && /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
export const isLanIpv4 = (ip: string) =>
  isIPv4(ip) && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);

export const reachability = (
  localUrl: string,
  override?: string,
  candidates = addresses,
): string | undefined => {
  if (override !== undefined) {
    if (override.length > 300 || !isReachabilityUrl(override)) return undefined;

    return override.replace(/\/+$/, "");
  }

  const url = URL.parse(localUrl);
  if (!url || !isReachabilityUrl(localUrl) || url.port === "0") return undefined;

  if (url.hostname === "0.0.0.0" || url.hostname === "[::]") {
    const ips = candidates();
    const host = ips.find(isTailscaleIpv4) ?? ips.find(isLanIpv4);
    if (!host) return undefined;
    url.hostname = host;
  } else if (!isTailscaleIpv4(url.hostname) && !isLanIpv4(url.hostname)) return undefined;

  const base = url.origin + url.pathname.replace(/\/+$/, "");

  return base.length <= 300 ? base : undefined;
};
