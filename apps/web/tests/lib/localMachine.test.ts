import { describe, expect, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus, LinkedEnvironment } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  bindingLabel,
  deriveLocalMachine,
  isOwnLink,
  isSelfEnvironment,
  type LocalMachineInput,
  remoteEnvironments,
} from "../../src/lib/localMachine.ts";

const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";
const WINDOWS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0";
const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0";
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148";
const binding = Schema.decodeUnknownSync(EnvironmentBinding);
const SELF = binding({ id: "env-pc", name: "Aidan-PC" });

const linkedMachine = (extra: Record<string, string>) =>
  Schema.decodeUnknownSync(LinkedEnvironment)({
    id: "env-air",
    name: "aidans-macbook-air",
    hostname: "aidans-macbook-air",
    os: "darwin",
    arch: "arm64",
    scuttleVersion: "1.0.0",
    status: "online",
    localServer: "up",
    lastSeenAt: null,
    createdAt: "2026-12-01T00:00:00Z",
    ...extra,
  });

const health = (extra: Partial<HealthStatus> = {}): HealthStatus => ({
  status: "ok",
  service: "scuttle-server",
  version: "1.0.0",
  uptimeMs: 1,
  databaseReady: true,
  timestamp: "2026-12-07T00:00:00Z",
  ...extra,
});

const derive = (input: Partial<LocalMachineInput>) =>
  deriveLocalMachine({
    health: health({ platform: "linux", hostname: "homeserver" }),
    desktopServerHost: null,
    pageHostname: "homeserver.tailnet.ts.net",
    userAgent: MAC_UA,
    ...input,
  });

describe("deriveLocalMachine", () => {
  test("labels a Linux server by its host when a macOS laptop browses to it", () => {
    const machine = derive({});

    expect(machine.viewerIsHere).toBe(false);
    expect(machine.label).toBe("homeserver");
    expect(machine.detail).toBe("Linux");
  });

  test("labels a Windows server by its linked machine name", () => {
    const machine = derive({
      health: health({ platform: "win32", hostname: "AIDAN-PC", linkedEnvironment: SELF }),
    });

    expect(machine.label).toBe("Aidan-PC");
    expect(machine.detail).toBe("Windows");
    expect(machine.linked).toEqual(SELF);
  });

  test("names the WSL distro for a server inside WSL", () => {
    const machine = derive({
      health: health({ platform: "linux", wslDistro: "Ubuntu", hostname: "Aidan-PC" }),
    });

    expect(machine.detail).toBe("WSL (Ubuntu)");
  });

  test("is here inside the desktop app whatever the page host", () => {
    const machine = derive({ desktopServerHost: "127.0.0.1", pageHostname: "views.local" });

    expect(machine.viewerIsHere).toBe(true);
    expect(machine.label).toBe("This machine");
  });

  test("is not here when the desktop app talks to a server on another host", () => {
    const machine = derive({
      desktopServerHost: "homeserver.tail.ts.net",
      health: health({ platform: "linux", hostname: "homeserver" }),
    });

    expect(machine.viewerIsHere).toBe(false);
    expect(machine.label).toBe("homeserver");
  });

  test("is here on loopback when the viewer OS matches the server", () => {
    for (const [userAgent, server] of [
      [LINUX_UA, { platform: "linux" }],
      [MAC_UA, { platform: "darwin" }],
      [WINDOWS_UA, { platform: "win32" }],
      [WINDOWS_UA, { platform: "linux", wslDistro: "Ubuntu" }],
    ] as const) {
      const machine = derive({
        pageHostname: "localhost",
        userAgent,
        health: health({ ...server, hostname: "box" }),
      });

      expect(machine.viewerIsHere).toBe(true);
    }
  });

  test("is not here on loopback when the viewer OS differs, as over an SSH tunnel", () => {
    const machine = derive({ pageHostname: "127.0.0.1", userAgent: MAC_UA });

    expect(machine.viewerIsHere).toBe(false);
    expect(machine.label).toBe("homeserver");
  });

  test("never matches a phone, even on loopback", () => {
    const machine = derive({ pageHostname: "[::1]", userAgent: PHONE_UA });

    expect(machine.viewerIsHere).toBe(false);
  });

  test("trusts loopback when the user agent is unknown", () => {
    expect(derive({ pageHostname: "localhost", userAgent: "" }).viewerIsHere).toBe(true);
  });

  test("falls back to a generic server label without a host name", () => {
    const machine = derive({ health: health({ platform: "linux" }) });

    expect(machine.label).toBe("Scuttle server");
    expect(machine.detail).toBe("Linux");
  });

  test("falls back to a generic label before health has loaded", () => {
    const machine = derive({ health: null });

    expect(machine.label).toBe("Scuttle server");
    expect(machine.detail).toBeNull();
  });
});

describe("deriveLocalMachine at the server", () => {
  const air = health({ platform: "darwin", hostname: "aidans-macbook-air" });

  test("shows This machine and the platform, never the host name", () => {
    for (const input of [
      { desktopServerHost: "127.0.0.1" },
      { pageHostname: "localhost", userAgent: MAC_UA },
    ]) {
      const machine = derive({ health: air, ...input });

      expect(machine.label).toBe("This machine");
      expect(machine.detail).toBe("macOS");
    }
  });

  test("has no detail when the platform is unknown", () => {
    const machine = derive({
      desktopServerHost: "127.0.0.1",
      health: health({ hostname: "aidans-macbook-air" }),
    });

    expect(machine.detail).toBeNull();
  });
});

describe("remoteEnvironments", () => {
  const atMac = derive({
    desktopServerHost: "127.0.0.1",
    health: health({ platform: "darwin", hostname: "Aidans-MacBook-Air.local" }),
  });

  test("drops a link to this host before the server reports it, ignoring case and .local", () => {
    const own = [
      linkedMachine({}),
      linkedMachine({ id: "env-old", hostname: "AIDANS-MACBOOK-AIR.local" }),
    ];

    expect(remoteEnvironments(atMac, own)).toEqual([]);
  });

  test("keeps another host and the same host name on another OS", () => {
    const others = [
      linkedMachine({ id: "env-mini", hostname: "mac-mini" }),
      linkedMachine({ id: "env-vm", os: "linux" }),
    ];

    expect(remoteEnvironments(atMac, others)).toEqual(others);
  });

  test("keeps a same-named link when the viewer is not at the server", () => {
    const remote = derive({
      health: health({ platform: "darwin", hostname: "aidans-macbook-air" }),
    });
    const environments = [linkedMachine({})];

    expect(remoteEnvironments(remote, environments)).toEqual(environments);
  });
});

describe("self link helpers", () => {
  const machine = derive({ health: health({ linkedEnvironment: SELF }) });

  test("recognises the server's own linked machine by id", () => {
    expect(isSelfEnvironment(machine, SELF.id)).toBe(true);
    expect(isSelfEnvironment(machine, null)).toBe(false);
    expect(isOwnLink(machine, linkedMachine({ id: SELF.id }))).toBe(true);
    expect(isOwnLink(machine, linkedMachine({}))).toBe(false);
  });

  test("labels no binding as the local machine and a binding by its own name", () => {
    expect(bindingLabel(machine, SELF)).toBe(SELF.name);
    expect(bindingLabel(machine, null)).toBe(machine.label);
    expect(bindingLabel(machine, binding({ id: "env-x", name: "laptop" }))).toBe("laptop");
  });
});
