import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dirname, "..", "..", "..", "scripts", "install.sh");

const hostAsset = (): string => {
  const os = process.platform === "darwin" ? "darwin" : "linux";
  const arch = process.arch === "arm64" ? "arm64" : "x64";

  return `scuttle-${os}-${arch}`;
};

function release(content: string, checksum?: string) {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-install-test-"));
  const assets = join(dir, "assets");
  const bin = join(dir, "bin");
  const asset = hostAsset();

  mkdirSync(assets);
  writeFileSync(join(assets, asset), content);

  const sum = checksum ?? createHash("sha256").update(content).digest("hex");

  writeFileSync(join(assets, "SHA256SUMS"), `${sum}  ${asset}\n${"0".repeat(64)}  scuttle-other\n`);

  return { assets, bin };
}

function runInstaller(assets: string, bin: string, extraEnv: Record<string, string> = {}) {
  return Bun.spawnSync(["sh", script], {
    env: {
      PATH: process.env.PATH ?? "",
      HOME: bin,
      SCUTTLE_INSTALL_BASE_URL: `file://${assets}`,
      SCUTTLE_INSTALL_DIR: bin,
      ...extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
}

// install.sh supports macOS, Linux and WSL. Native Windows has its own installer and no sh.
describe.skipIf(process.platform === "win32")("scripts/install.sh", () => {
  test("is valid POSIX sh and keeps the default URL literal the Connect server rewrites", async () => {
    expect(Bun.spawnSync(["sh", "-n", script]).exitCode).toBe(0);
    expect(await Bun.file(script).text()).toContain(
      'SCUTTLE_CONNECT_URL="${SCUTTLE_CONNECT_URL:-${SCUTTLE_CLOUD_URL:-https://api.usescuttle.com}}"',
    );
  });

  test("installs an executable and prints the next step when the checksum matches", () => {
    const { assets, bin } = release("#!/bin/sh\necho fake\n");
    const result = runInstaller(assets, bin);
    const installed = join(bin, "scuttle");

    expect(result.exitCode).toBe(0);
    expect(statSync(installed).mode & 0o755).toBe(0o755);
    expect(result.stdout.toString()).toContain(`${installed} serve`);
    expect(result.stdout.toString()).toContain(`${installed} pair`);
    expect(result.stdout.toString()).toContain("Scuttle Connect");
    expect(readdirSync(bin)).toEqual(["scuttle"]);
  });

  test("adds --server to the next step for SCUTTLE_CONNECT_URL or legacy SCUTTLE_CLOUD_URL", () => {
    const { assets, bin } = release("#!/bin/sh\n");
    const connect = runInstaller(assets, bin, { SCUTTLE_CONNECT_URL: "https://connect.test" });
    expect(connect.stdout.toString()).toContain("pair --server https://connect.test");

    const legacy = runInstaller(assets, bin, { SCUTTLE_CLOUD_URL: "https://self.test" });
    expect(legacy.stdout.toString()).toContain("pair --server https://self.test");
  });

  test("pins curl to https and TLS 1.2 for an https download URL", () => {
    const { assets, bin } = release("#!/bin/sh\n");
    const stubDir = mkdtempSync(join(tmpdir(), "scuttle-install-curl-"));
    const log = join(stubDir, "curl.log");
    const stub = join(stubDir, "curl");

    writeFileSync(
      stub,
      [
        "#!/bin/sh",
        'printf \'%s\\n\' "$*" >> "$CURL_LOG"',
        'out=""; url=""',
        'while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; https://*) url="$1"; shift ;; *) shift ;; esac; done',
        'cp "$CURL_ASSETS/${url##*/}" "$out"',
        "",
      ].join("\n"),
    );
    chmodSync(stub, 0o755);

    const result = runInstaller(assets, bin, {
      PATH: `${stubDir}:${process.env.PATH ?? ""}`,
      SCUTTLE_INSTALL_BASE_URL: "https://releases.test/download",
      CURL_LOG: log,
      CURL_ASSETS: assets,
    });
    const lines = readFileSync(log, "utf8").trim().split("\n");

    expect(result.exitCode).toBe(0);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toStartWith("--proto =https --tlsv1.2 -fsSL https://");
  });

  test("installs nothing when the checksum is wrong", () => {
    const { assets, bin } = release("#!/bin/sh\n", "f".repeat(64));
    const result = runInstaller(assets, bin);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain("checksum mismatch");
    expect(existsSync(join(bin, "scuttle"))).toBe(false);
    expect(existsSync(bin) ? readdirSync(bin) : []).toEqual([]);
  });
});
