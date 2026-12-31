import { isIP } from "node:net";

export interface HostRules {
  readonly boundHost: string;
  readonly machineName: string;
  /** Hosts the user named, such as a tailnet name that proxies to this server. */
  readonly extraHosts: ReadonlyArray<string>;
}

export type GuardVerdict =
  | { readonly kind: "pass" }
  | { readonly kind: "reject"; readonly message: string };

const pass: GuardVerdict = { kind: "pass" };
const reject = (message: string): GuardVerdict => ({ kind: "reject", message });

const bare = (hostname: string) => hostname.toLowerCase().replace(/^\[|\]$/g, "");

const isLoopback = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "::1" ||
  (isIP(hostname) === 4 && hostname.startsWith("127."));

const parseHost = (host: string): URL | null => {
  const url = /[/@?#\\\s]/.test(host) ? null : URL.parse(`http://${host}`);
  return url !== null && url.hostname !== "" ? url : null;
};

/** Reads hostnames from a comma-separated list of hosts or URLs. */
export const parseAllowedHosts = (list: string | undefined): ReadonlyArray<string> =>
  (list ?? "").split(",").flatMap((entry) => {
    const text = entry.trim();
    const url = /^https?:\/\//i.test(text) ? URL.parse(text) : parseHost(text);
    return url === null || url.hostname === "" ? [] : [bare(url.hostname)];
  });

const isAllowedHostname = (hostname: string, rules: HostRules): boolean => {
  const bound = bare(rules.boundHost);
  if (isLoopback(hostname) || hostname === bound || rules.extraHosts.includes(hostname))
    return true;
  if (isLoopback(bound)) return false;

  // DNS rebinding needs a name the attacker controls, so a literal address is safe here.
  const machine = rules.machineName.toLowerCase();
  return isIP(hostname) !== 0 || hostname === machine || hostname === `${machine}.local`;
};

const isTrustedOriginFor = (origin: string, host: URL, rules: HostRules): boolean => {
  const url = URL.parse(origin);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return false;
  // Only hosts are compared, because a proxy that ends TLS changes the scheme.
  return url.host === host.host || rules.extraHosts.includes(bare(url.hostname));
};

const isPageNavigation = (request: Request): boolean =>
  request.method === "GET" &&
  !new URL(request.url).pathname.startsWith("/api/") &&
  request.headers.get("sec-fetch-mode") === "navigate" &&
  request.headers.get("sec-fetch-dest") === "document";

/**
 * Stops other websites from reaching this server through the user's browser. A rebound DNS name
 * shows in `Host`, and a cross-origin call shows in `Origin` or `Sec-Fetch-Site`.
 */
export const guardRequest = (request: Request, rules: HostRules): GuardVerdict => {
  const host = parseHost(request.headers.get("host") ?? "");
  if (host === null || !isAllowedHostname(bare(host.hostname), rules))
    return reject("This host name is not allowed. Add it to SCUTTLE_ALLOWED_HOSTS to use it.");

  const origin = request.headers.get("origin");
  if (origin !== null && !isTrustedOriginFor(origin, host, rules))
    return reject("Requests from other sites are not allowed.");

  const site = request.headers.get("sec-fetch-site");
  if ((site === "cross-site" || site === "same-site") && !isPageNavigation(request))
    return reject("Requests from other sites are not allowed.");

  return pass;
};
