import { describe, expect, it } from "bun:test";
import {
  describeRemoteFailure,
  parseHostFacts,
} from "../../../src/services/environment/ssh/remoteScuttle.ts";
import { HOST_FACTS, sshFailure } from "./fakeSshHost.ts";

describe("parseHostFacts", () => {
  it("skips a login banner and names the platform as linked machines do", () => {
    expect(parseHostFacts(HOST_FACTS)).toEqual({
      hostname: "devbox.lan",
      os: "linux",
      arch: "x64",
      scuttleVersion: "0.9.7",
    });
    expect(parseHostFacts("scuttle-host-facts\nDarwin\narm64\nmini\n0.9.7")).toMatchObject({
      os: "darwin",
      arch: "arm64",
    });
  });

  it("rejects output without every fact", () => {
    expect(parseHostFacts("")).toBeNull();
    expect(parseHostFacts("Linux\nx86_64\ndevbox\n0.9.7")).toBeNull();
    expect(parseHostFacts("scuttle-host-facts\nLinux\nx86_64\ndevbox")).toBeNull();
  });
});

describe("describeRemoteFailure", () => {
  const reasonOf = (stderr: string, code?: number) =>
    describeRemoteFailure("dev@box", sshFailure(stderr, code)).reason;

  it("separates ssh failures from failures on the host", () => {
    expect(reasonOf("Host key verification failed.")).toBe("host_key_unknown");
    expect(reasonOf("dev@box: Permission denied (publickey).")).toBe("auth");
    expect(reasonOf("ssh: connect to host box port 22: Connection refused")).toBe("connect");
    expect(reasonOf("scuttle-not-installed", 3)).toBe("scuttle_missing");
    expect(reasonOf("'sh' is not recognized as an internal or external command,", 1)).toBe(
      "windows_host",
    );
  });

  it("tells the user how to install Scuttle, and keeps the host's own words otherwise", () => {
    expect(describeRemoteFailure("dev@box", sshFailure("scuttle-not-installed", 3)).message).toBe(
      "Scuttle is not installed on dev@box. Run `curl -fsSL https://api.usescuttle.com/install.sh | sh` there, then try again.",
    );
    expect(describeRemoteFailure("dev@box", sshFailure("disk full", 1))).toMatchObject({
      reason: "failed",
      message: "SSH to dev@box failed: disk full",
    });
  });
});
