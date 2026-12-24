import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  DeviceHostId,
  type DevicePlatformAvailability,
  SshDeviceHostConfig,
  SshDeviceHostInput,
  type SshFailureReason,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type {
  DeviceCommandResult,
  DeviceCommandRunner,
} from "../../src/services/device/DeviceHost.ts";
import {
  classifySshFailure,
  remoteExec,
  sshCommandArgs,
  sshForwardArgs,
} from "../../src/services/device/sshCommand.ts";
import { quoteRemoteArg, remoteDeviceScript } from "../../src/services/device/sshDeviceScript.ts";
import {
  decodeProbeOutput,
  sshHostOwner,
  testSshHost,
} from "../../src/services/device/SshDeviceHost.ts";
import { removeDir } from "../support/removeDir.ts";

const CONFIG = Schema.decodeUnknownSync(SshDeviceHostConfig)({
  id: "ssh-mac",
  label: "Studio Mac",
  target: "dev@studio.tailnet.ts.net",
  port: 2222,
  identityFile: "/home/dev/.ssh/id_ed25519",
});

const PLATFORMS: ReadonlyArray<DevicePlatformAvailability> = [
  { platform: "ios", available: true, reason: null },
  { platform: "android", available: false, reason: "Android SDK was not found on the SSH host." },
];

const PROBE = {
  nodePath: "/opt/homebrew/bin/node",
  platforms: PLATFORMS,
  tools: {
    hub: { requiredVersion: "0.26.2", installedVersions: ["0.26.2"], runningVersion: null },
    agent: { requiredVersion: "0.21.47", installedVersions: [], runningVersion: null },
  },
};

const failed = (code: number, stderr: string): DeviceCommandResult => ({
  code,
  stderr,
  stdout: "",
});

const reasonOf = (result: DeviceCommandResult): SshFailureReason =>
  classifySshFailure(CONFIG.target, result).reason;

describe("SSH failure classification", () => {
  it("names host key, auth, DNS, and connect failures from ssh's own exit code", () => {
    const cases: ReadonlyArray<readonly [string, SshFailureReason]> = [
      [
        "@@@@@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\n@@@@@@@@",
        "host_key_changed",
      ],
      [
        "No ED25519 host key is known for studio and you have requested strict checking.\nHost key verification failed.",
        "host_key_unknown",
      ],
      ["dev@studio: Permission denied (publickey,password).", "auth"],
      ["ssh: Could not resolve hostname studio: Name or service not known", "resolve"],
      ["ssh: connect to host studio port 2222: Connection refused", "connect"],
    ];

    for (const [stderr, reason] of cases) expect(reasonOf(failed(255, stderr))).toBe(reason);
  });

  it("recognizes a Windows host and a missing Node on the SSH PATH", () => {
    expect(reasonOf(failed(1, "'sh' is not recognized as an internal or external command,"))).toBe(
      "windows_host",
    );
    expect(reasonOf(failed(9009, ""))).toBe("windows_host");
    expect(reasonOf(failed(3, "Node is missing from the non-interactive SSH PATH"))).toBe(
      "node_missing",
    );
  });

  it("keeps the bootstrap's own message for other failures", () => {
    const failure = classifySshFailure(
      CONFIG.target,
      failed(1, "Node 22.12 or newer is required on the SSH host; found v20.1.0."),
    );

    expect(failure.reason).toBe("failed");
    expect(failure.message).toContain("Node 22.12 or newer is required");
  });

  it("does not treat a remote command's exit code as an ssh connect failure", () => {
    expect(reasonOf(failed(1, "ssh: connect to host studio port 22: Connection refused"))).toBe(
      "failed",
    );
  });

  it("tells the user how to fix an untrusted host key", () => {
    const { message } = classifySshFailure(
      CONFIG.target,
      failed(255, "Host key verification failed."),
    );

    expect(message).toContain(`ssh ${CONFIG.target}`);
    expect(message).toContain("verify the fingerprint");
  });
});

describe("SSH command arguments", () => {
  it("never prompts and ends options before the target", () => {
    const args = sshCommandArgs(CONFIG, "true");

    expect(args.slice(0, 4)).toEqual(["-o", "BatchMode=yes", "-o", "ConnectTimeout=15"]);
    expect(args).toContain("-p");
    expect(args[args.indexOf("-p") + 1]).toBe("2222");
    expect(args[args.indexOf("-i") + 1]).toBe("/home/dev/.ssh/id_ed25519");
    expect(args.slice(-3)).toEqual(["--", CONFIG.target, "true"]);
  });

  it("forwards loopback ports only", () => {
    const args = sshForwardArgs(CONFIG, [
      { localPort: 41000, remotePort: 5100 },
      { localPort: 41001, remotePort: 5200 },
    ]);

    expect(args).toContain("-N");
    expect(args).toContain("ExitOnForwardFailure=yes");
    expect(args.filter((arg, index) => args[index - 1] === "-L")).toEqual([
      "127.0.0.1:41000:127.0.0.1:5100",
      "127.0.0.1:41001:127.0.0.1:5200",
    ]);
  });

  // The quoted line runs in the login shell of the remote Unix host, never on Windows.
  it.skipIf(process.platform === "win32")(
    "passes every remote argument through the remote shell unchanged",
    () => {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-ssh-quote-"));
      try {
        const args = ["%s\\n", "a b;rm -rf ~", "it's", "$(whoami)"];
        const result = Bun.spawnSync(["sh", "-c", remoteExec("owner1", "printf", args)], {
          env: { HOME: home, PATH: process.env.PATH ?? "/usr/bin:/bin" },
        });

        expect(result.stdout.toString()).toBe("a b;rm -rf ~\nit's\n$(whoami)\n");
        expect(
          NodeFS.existsSync(NodePath.join(home, ".scuttle", "device", "hosts", "owner1")),
        ).toBe(true);
      } finally {
        removeDir(home);
      }
    },
  );

  it("escapes a single quote inside a remote argument", () => {
    expect(quoteRemoteArg("it's")).toBe(`'it'"'"'s'`);
  });
});

describe("SSH host config", () => {
  const decodeInput = Schema.decodeUnknownSync(SshDeviceHostInput);

  it("accepts user@host targets with an optional port and key", () => {
    expect(decodeInput({ label: "Mac", target: "dev@192.168.1.20", port: 22 })).toEqual({
      label: "Mac",
      target: "dev@192.168.1.20",
      port: 22,
    });
  });

  it("rejects targets and key paths that ssh would read as options or shell syntax", () => {
    const invalid = [
      { label: "x", target: "-oProxyCommand=touch /tmp/pwned" },
      { label: "x", target: "host;reboot" },
      { label: "x", target: "host name" },
      { label: "x", target: "host", port: 70000 },
      { label: "x", target: "host", identityFile: "-F/etc/passwd" },
      { label: "", target: "host" },
    ];

    for (const input of invalid) expect(() => decodeInput(input)).toThrow();
  });
});

describe("SSH host test", () => {
  const runnerReturning = (result: DeviceCommandResult) => {
    const calls: Array<{ command: string; args: ReadonlyArray<string>; stdin?: string }> = [];
    const runner: DeviceCommandRunner = (command, args, options) =>
      Effect.sync(() => {
        calls.push({
          command,
          args,
          ...(options?.stdin === undefined ? {} : { stdin: options.stdin }),
        });
        return result;
      });
    return { runner, calls };
  };

  it("decodes the probe's last line, ignoring login banners", async () => {
    const { runner, calls } = runnerReturning({
      code: 0,
      stderr: "",
      stdout: `Welcome to macOS\n${JSON.stringify(PROBE)}\n`,
    });
    const result = await Effect.runPromise(testSshHost(CONFIG, "/data", runner));

    expect(result).toEqual({
      kind: "ok",
      nodePath: PROBE.nodePath,
      platforms: PROBE.platforms,
      toolVersions: PROBE.tools,
    });
    expect(calls[0]?.command).toBe("ssh");
    expect(calls[0]?.stdin).toContain('const mode = "probe";');
    expect(calls[0]?.stdin).toContain('const hubVersion = "0.26.2";');
  });

  it("reports unreadable probe output and ssh failures as failed results", async () => {
    const garbage = await Effect.runPromise(
      testSshHost(
        CONFIG,
        "/data",
        runnerReturning({ code: 0, stderr: "", stdout: "{oops" }).runner,
      ),
    );
    const hostKey = await Effect.runPromise(
      testSshHost(
        CONFIG,
        "/data",
        runnerReturning(failed(255, "Host key verification failed.")).runner,
      ),
    );

    expect(garbage).toMatchObject({ kind: "failed", reason: "failed" });
    expect(hostKey).toMatchObject({ kind: "failed", reason: "host_key_unknown" });
  });

  it("sends a remote script that parses as JavaScript in every mode", () => {
    for (const mode of ["probe", "start", "stop"] as const) {
      expect(() => new Function(remoteDeviceScript("owner", mode, true))).not.toThrow();
    }
  });

  it("probes without installing anything", () => {
    const script = remoteDeviceScript("owner", "probe", false);
    const probeBranch = script.slice(
      script.indexOf("if (mode === 'probe')"),
      script.indexOf("fs.mkdirSync(state"),
    );

    expect(probeBranch).not.toContain("install(");
    expect(probeBranch).toContain("return;");
  });

  it("keeps state folders apart per server and host", () => {
    const owner = sshHostOwner("/data", DeviceHostId.make("ssh-mac"));

    expect(owner).toMatch(/^[0-9a-f]{24}$/);
    expect(sshHostOwner("/other", "ssh-mac")).not.toBe(owner);
    expect(decodeProbeOutput(JSON.stringify(PROBE))._tag).toBe("Some");
  });
});
