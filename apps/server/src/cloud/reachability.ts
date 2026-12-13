import { networkInterfaces } from "node:os";

const isReachabilityUrl = (value: string): boolean => {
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

const tailscale = (ip: string) => /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
const lan = (ip: string) => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);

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
    const host = ips.find(tailscale) ?? ips.find(lan);
    if (!host) return undefined;
    url.hostname = host;
  } else if (!tailscale(url.hostname) && !lan(url.hostname)) return undefined;

  const base = url.origin + url.pathname.replace(/\/+$/, "");

  return base.length <= 300 ? base : undefined;
};
