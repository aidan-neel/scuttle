import { describe, expect, test } from "bun:test";
import type { DevServerSnapshot, TunnelSnapshot } from "@scuttle/contracts";
import { DevServerId, ProjectId, TunnelId } from "@scuttle/shared/ids";
import {
  applyDevServerEvent,
  serversForProject,
  tunnelHref,
} from "../../../src/components/devServers/devServerState.ts";

const PROJECT = ProjectId.make("project-1");

const server = (id: string, startedAt: string, live: boolean): DevServerSnapshot => {
  const common = {
    id: DevServerId.make(id),
    origin: "managed" as const,
    projectId: PROJECT,
    threadId: null,
    name: id,
    command: "bun run dev",
    cwd: "/repo",
    startedAt,
    lastOutputAt: null,
  };
  return live
    ? { ...common, status: "running", pid: 1, port: 5173, url: "http://localhost:5173" }
    : { ...common, status: "stopped", exitCode: 0, stoppedAt: startedAt };
};

const TUNNEL: TunnelSnapshot = {
  id: TunnelId.make("tn-1"),
  label: "web",
  transport: "local",
  environmentId: null,
  environmentName: "This machine",
  devServerId: null,
  remoteHost: "127.0.0.1",
  remotePort: 5173,
  localPort: 41000,
  localUrl: "http://localhost:41000",
  proxyPath: "/api/tunnels/tn-1/proxy/",
  openedAt: "2026-12-08T00:00:00.000Z",
  status: "open",
};

describe("tunnelHref", () => {
  test("uses the local URL when the page is on this machine", () => {
    const page = { hostname: "127.0.0.1", origin: "http://127.0.0.1:5173", desktop: false };
    expect(tunnelHref(TUNNEL, page)).toBe("http://localhost:41000");
  });

  test("uses the local URL inside the desktop app", () => {
    const page = { hostname: "", origin: "views://mainview", desktop: true };
    expect(tunnelHref(TUNNEL, page)).toBe("http://localhost:41000");
  });

  test("routes through the server proxy when the page is opened from another machine", () => {
    const page = { hostname: "box.lan", origin: "https://box.lan:8443", desktop: false };
    expect(tunnelHref(TUNNEL, page)).toBe("https://box.lan:8443/api/tunnels/tn-1/proxy/");
  });
});

describe("applyDevServerEvent", () => {
  test("replaces a server in place and removes closed tunnels", () => {
    const old = server("a", "2026-12-08T00:00:00.000Z", true);
    const registry = {
      servers: [old, server("b", "2026-12-08T00:00:00.000Z", true)],
      tunnels: [TUNNEL],
    };
    const stopped = server("a", "2026-12-08T00:00:00.000Z", false);

    const updated = applyDevServerEvent(registry, { kind: "devServer.updated", server: stopped });
    const closed = applyDevServerEvent(updated, { kind: "tunnel.closed", tunnelId: TUNNEL.id });

    expect(closed.servers.map((entry) => `${entry.id}:${entry.status}`)).toEqual([
      "a:stopped",
      "b:running",
    ]);
    expect(closed.tunnels).toEqual([]);
  });
});

describe("serversForProject", () => {
  test("puts live servers first, newest first, and keeps project-less servers", () => {
    const orphan = { ...server("orphan", "2026-12-08T03:00:00.000Z", false), projectId: null };
    const foreign = {
      ...server("foreign", "2026-12-08T04:00:00.000Z", true),
      projectId: ProjectId.make("p2"),
    };
    const list = [
      server("old-live", "2026-12-08T01:00:00.000Z", true),
      orphan,
      foreign,
      server("new-live", "2026-12-08T02:00:00.000Z", true),
    ];

    expect(serversForProject(list, PROJECT).map((entry) => entry.id)).toEqual([
      DevServerId.make("new-live"),
      DevServerId.make("old-live"),
      DevServerId.make("orphan"),
    ]);
  });
});
