import type { DevServerSnapshot, ServerPushEvent, TunnelSnapshot } from "@scuttle/contracts";
import type { ProjectId, ThreadId } from "@scuttle/shared/ids";

export type DevServerPushEvent = Extract<
  ServerPushEvent,
  { readonly kind: "devServer.updated" | "devServer.removed" | "tunnel.updated" | "tunnel.closed" }
>;

export interface DevServerRegistry {
  readonly servers: ReadonlyArray<DevServerSnapshot>;
  readonly tunnels: ReadonlyArray<TunnelSnapshot>;
}

export type DevServersState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | ({ readonly kind: "ready" } & DevServerRegistry);

/** The project, thread and folder new dev servers start in. */
export interface DevServerScope {
  readonly projectId: ProjectId;
  readonly threadId?: ThreadId | undefined;
  readonly cwd: string;
}

const DEV_SERVER_EVENTS: ReadonlySet<string> = new Set([
  "devServer.updated",
  "devServer.removed",
  "tunnel.updated",
  "tunnel.closed",
]);

export const isDevServerEvent = (event: ServerPushEvent): event is DevServerPushEvent =>
  DEV_SERVER_EVENTS.has(event.kind);

const upsert = <T extends { readonly id: string }>(items: ReadonlyArray<T>, next: T) => {
  const index = items.findIndex((item) => item.id === next.id);
  return index === -1 ? [...items, next] : items.with(index, next);
};

export const applyDevServerEvent = (
  registry: DevServerRegistry,
  event: DevServerPushEvent,
): DevServerRegistry => {
  switch (event.kind) {
    case "devServer.updated":
      return { ...registry, servers: upsert(registry.servers, event.server) };
    case "devServer.removed":
      return {
        ...registry,
        servers: registry.servers.filter((server) => server.id !== event.serverId),
      };
    case "tunnel.updated":
      return { ...registry, tunnels: upsert(registry.tunnels, event.tunnel) };
    case "tunnel.closed":
      return {
        ...registry,
        tunnels: registry.tunnels.filter((tunnel) => tunnel.id !== event.tunnelId),
      };
  }
};

export const isLive = (server: DevServerSnapshot) =>
  server.status === "starting" || server.status === "running";

const byLiveThenNewest = (a: DevServerSnapshot, b: DevServerSnapshot) =>
  Number(isLive(b)) - Number(isLive(a)) || b.startedAt.localeCompare(a.startedAt);

/** Servers started outside any project stay visible everywhere, so nothing running is ever hidden. */
export const serversForProject = (
  servers: ReadonlyArray<DevServerSnapshot>,
  projectId: ProjectId,
) =>
  servers
    .filter((server) => server.projectId === projectId || server.projectId === null)
    .toSorted(byLiveThenNewest);

export const activeCount = (
  servers: ReadonlyArray<DevServerSnapshot>,
  tunnels: ReadonlyArray<TunnelSnapshot>,
) => servers.filter(isLive).length + tunnels.filter((tunnel) => tunnel.status === "open").length;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export interface PageLocation {
  readonly hostname: string;
  readonly origin: string;
  readonly desktop: boolean;
}

/** A browser on another machine can't reach this server's loopback, so it goes through the server's proxy. */
export const tunnelHref = (tunnel: TunnelSnapshot, page: PageLocation) =>
  page.desktop || LOOPBACK_HOSTS.has(page.hostname)
    ? tunnel.localUrl
    : new URL(tunnel.proxyPath, page.origin).href;

export const displayUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
