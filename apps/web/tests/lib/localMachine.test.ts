import { describe, expect, test } from "bun:test";
import { EnvironmentBinding, type HealthStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  bindingLabel,
  deriveLocalMachine,
  isSelfEnvironment,
  type LocalMachineInput,
} from "../../src/lib/localMachine.ts";

const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";
const WINDOWS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0";
const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0";
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148";
const binding = Schema.decodeUnknownSync(EnvironmentBinding);
const SELF = binding({ id: "env-pc", name: "Aidan-PC" });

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
    expect(machine.detail).toBe("AIDAN-PC · Windows");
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

describe("self link helpers", () => {
  const machine = derive({ health: health({ linkedEnvironment: SELF }) });

  test("recognises the server's own linked machine by id", () => {
    expect(isSelfEnvironment(machine, SELF.id)).toBe(true);
    expect(isSelfEnvironment(machine, null)).toBe(false);
  });

  test("labels no binding as the local machine and a binding by its own name", () => {
    expect(bindingLabel(machine, SELF)).toBe(SELF.name);
    expect(bindingLabel(machine, null)).toBe(machine.label);
    expect(bindingLabel(machine, binding({ id: "env-x", name: "laptop" }))).toBe("laptop");
  });
});
