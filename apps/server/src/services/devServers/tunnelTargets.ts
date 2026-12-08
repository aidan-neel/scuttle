export type LoopbackHost =
  | { readonly kind: "ok"; readonly host: "127.0.0.1" | "::1" }
  | { readonly kind: "forbidden"; readonly detail: string };

const SSH_TARGET = /^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** The SSRF guard: a tunnel only ever reaches a loopback port, so any other host is refused. */
export const resolveLoopbackHost = (raw: string | undefined): LoopbackHost => {
  const host = (raw ?? "127.0.0.1").trim().toLowerCase();

  if (host === "127.0.0.1" || host === "localhost") return { kind: "ok", host: "127.0.0.1" };
  if (host === "::1" || host === "[::1]") return { kind: "ok", host: "::1" };

  return {
    kind: "forbidden",
    detail: `Tunnels only reach loopback ports (127.0.0.1, localhost, or ::1), not "${host.slice(0, 80)}". Run the service on the chosen machine and bind it to localhost.`,
  };
};

/** True when `target` is safe to pass to ssh as one argv element after `--`. */
export const isValidSshTarget = (target: string): boolean =>
  target.length <= 255 && !target.startsWith("-") && SSH_TARGET.test(target);

export const tunnelKey = (environmentId: string | null, remotePort: number): string =>
  `${environmentId ?? "local"}:${remotePort}`;

export const tunnelLabel = (environmentName: string, remotePort: number): string =>
  `${environmentName}:${remotePort}`;

export const tunnelLocalUrl = (localPort: number): string => `http://127.0.0.1:${localPort}`;

export const tunnelProxyPath = (id: string): string => `/api/tunnels/${id}/proxy/`;
