import { describe, expect, it } from "bun:test";
import type { LinkedEnvironment, SshDeviceHostConfig } from "@scuttle/contracts";
import { DeviceHostId, EnvironmentId } from "@scuttle/contracts";
import {
  matchSshHost,
  resolveLinkedEnvironment,
} from "../../../src/services/devServers/tunnelEnvironment.ts";
import {
  isValidSshTarget,
  resolveLoopbackHost,
} from "../../../src/services/devServers/tunnelTargets.ts";

describe("resolveLoopbackHost", () => {
  it("defaults to 127.0.0.1", () => {
    expect(resolveLoopbackHost(undefined)).toEqual({ kind: "ok", host: "127.0.0.1" });
  });

  const allowed: Array<[string, "127.0.0.1" | "::1"]> = [
    ["127.0.0.1", "127.0.0.1"],
    ["localhost", "127.0.0.1"],
    ["LOCALHOST", "127.0.0.1"],
    [" 127.0.0.1 ", "127.0.0.1"],
    ["::1", "::1"],
    ["[::1]", "::1"],
  ];
  for (const [input, host] of allowed) {
    it(`allows ${input} as ${host}`, () => {
      expect(resolveLoopbackHost(input)).toEqual({ kind: "ok", host });
    });
  }

  const refused = [
    "169.254.169.254",
    "0.0.0.0",
    "10.0.0.5",
    "172.16.0.1",
    "192.168.0.1",
    "127.0.0.2",
    "example.com",
    "127.0.0.1@evil.com",
    "localhost.evil.com",
    "127.0.0.1:8080",
    "::",
    "[::ffff:127.0.0.1]",
    "",
    "127.0.0.1\n169.254.169.254",
    "http://127.0.0.1",
  ];
  for (const input of refused) {
    it(`refuses ${JSON.stringify(input)}`, () => {
      expect(resolveLoopbackHost(input).kind).toBe("forbidden");
    });
  }
});

describe("isValidSshTarget", () => {
  it("accepts plain hosts and user@host", () => {
    for (const target of ["mini", "mini.local", "user@host", "a_b@10.0.0.2", "host:22"]) {
      expect(isValidSshTarget(target)).toBe(true);
    }
  });

  it("rejects option injection and shell metacharacters", () => {
    const hostile = [
      "-oProxyCommand=x",
      "-ofoo@host",
      "host;rm -rf /",
      "host name",
      "$(id)@host",
      "host`id`",
      "host|cat",
      "",
      "user@",
      "a".repeat(256),
    ];
    for (const target of hostile) expect(isValidSshTarget(target)).toBe(false);
  });
});

const environment = (overrides: Partial<LinkedEnvironment> = {}): LinkedEnvironment => ({
  id: EnvironmentId.make("env_1"),
  name: "Mac mini",
  hostname: "Minis-Mac.local",
  os: "darwin",
  arch: "arm64",
  scuttleVersion: "1.0.0",
  status: "online",
  localServer: "up",
  lastSeenAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const host = (label: string, target: string, port?: number): SshDeviceHostConfig => ({
  id: DeviceHostId.make(label),
  label,
  target,
  ...(port === undefined ? {} : { port }),
});

describe("matchSshHost", () => {
  it("matches the target host part against the hostname, case-insensitively", () => {
    const hosts = [host("other", "me@else"), host("mini", "me@minis-mac.local", 2222)];

    expect(matchSshHost(environment(), hosts)?.label).toBe("mini");
  });

  it("matches the short hostname before the first dot", () => {
    expect(matchSshHost(environment(), [host("x", "me@minis-mac.tail.ts.net")])?.label).toBe("x");
  });

  it("falls back to the host label equal to the environment name", () => {
    expect(matchSshHost(environment(), [host("mac mini", "me@10.0.0.9")])?.target).toBe(
      "me@10.0.0.9",
    );
  });

  it("returns null when nothing matches", () => {
    expect(matchSshHost(environment(), [host("other", "me@else")])).toBeNull();
  });
});

describe("resolveLinkedEnvironment", () => {
  const id = EnvironmentId.make("env_1");

  it("uses the matching device host with its port and identity", () => {
    const outcome = resolveLinkedEnvironment(
      id,
      [environment()],
      [{ ...host("mini", "me@minis-mac.local", 2222), identityFile: "/k" }],
    );

    expect(outcome).toEqual({
      kind: "ok",
      environment: {
        id,
        name: "Mac mini",
        ssh: { target: "me@minis-mac.local", port: 2222, identityFile: "/k" },
      },
    });
  });

  it("falls back to the hostname when no device host matches", () => {
    const outcome = resolveLinkedEnvironment(id, [environment()], []);

    expect(outcome).toEqual({
      kind: "ok",
      environment: { id, name: "Mac mini", ssh: { target: "Minis-Mac.local" } },
    });
  });

  it("explains an unknown environment and how to link it", () => {
    const outcome = resolveLinkedEnvironment(EnvironmentId.make("nope"), [environment()], []);

    expect(outcome.kind === "error" && outcome.detail).toContain("scuttle pair");
  });

  it("reports an offline environment", () => {
    const outcome = resolveLinkedEnvironment(id, [environment({ status: "offline" })], []);

    expect(outcome.kind === "error" && outcome.detail).toContain("offline");
  });

  it("rejects a hostname that is not a valid ssh target", () => {
    for (const hostname of ["-oProxyCommand=x", "host;rm -rf /"]) {
      const outcome = resolveLinkedEnvironment(id, [environment({ hostname })], []);

      expect(outcome.kind).toBe("error");
    }
  });
});
