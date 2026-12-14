import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { runCli } from "../src/cli.ts";
import { systemdUnitPath } from "../src/service/systemd.ts";
import { json, makeHarness, ok } from "./harness.ts";

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

const releaseBody = (tag: string, assets: ReadonlyArray<{ name: string; url: string }>) => ({
  tag_name: tag,
  html_url: `https://github.com/aidan-neel/scuttle/releases/tag/${tag}`,
  assets: assets.map((asset) => ({ name: asset.name, browser_download_url: asset.url })),
});

describe("scuttle update", () => {
  test("reports up to date when running the latest release", async () => {
    const h = makeHarness(() => json(200, releaseBody("v0.8.0", [])), { version: "0.8.0" });

    expect(await runCli(["update"], h.deps)).toBe(0);
    expect(h.out()).toContain("Scuttle v0.8.0 is already up to date.");
  });

  test("--check reports an available release without touching the binary", async () => {
    const h = makeHarness(() => json(200, releaseBody("v0.9.0", [])), { version: "0.8.0" });

    expect(await runCli(["update", "--check"], h.deps)).toBe(0);
    expect(h.out()).toContain("Scuttle v0.9.0 is available (currently v0.8.0).");
  });

  test("downloads, verifies SHA-256, replaces the binary, and restarts a running service", async () => {
    const nextBytes = new TextEncoder().encode("updated-cli-binary");
    const sums = `${sha256(nextBytes)}  scuttle-linux-x64\n`;
    const h = makeHarness(
      (call) => {
        if (call.url.includes("/releases/latest")) {
          return json(
            200,
            releaseBody("v0.9.0", [
              { name: "scuttle-linux-x64", url: "https://example.test/scuttle-linux-x64" },
              { name: "SHA256SUMS", url: "https://example.test/SHA256SUMS" },
            ]),
          );
        }
        if (call.url.endsWith("/SHA256SUMS")) return new Response(sums, { status: 200 });
        if (call.url.endsWith("/scuttle-linux-x64"))
          return new Response(nextBytes, { status: 200 });

        return json(404);
      },
      { version: "0.8.0", platform: "linux", arch: "x64" },
    );

    const binaryPath = join(h.home, "scuttle");
    writeFileSync(binaryPath, "old-cli-binary");
    h.deps.selfCommand = [binaryPath];

    const unitPath = systemdUnitPath(h.deps);
    mkdirSync(dirname(unitPath), { recursive: true });
    writeFileSync(unitPath, "[Unit]\n");
    h.setExec((command) => (command.includes("is-active") ? ok("active\n") : ok()));

    expect(await runCli(["update"], h.deps)).toBe(0);
    expect(readFileSync(binaryPath, "utf8")).toBe("updated-cli-binary");
    expect(h.out()).toContain("Updated Scuttle from v0.8.0 to v0.9.0.");
    expect(h.out()).toContain("Restarted background service.");
    expect(h.execs).toContainEqual(["systemctl", "--user", "restart", "scuttle-connect.service"]);
  });

  test("refuses to self-update when running from source under bun", async () => {
    const h = makeHarness(() => json(200, releaseBody("v0.9.0", [])), {
      version: "0.8.0",
      selfCommand: ["/usr/bin/bun", "/repo/apps/cli/src/main.ts"],
    });

    expect(await runCli(["update"], h.deps)).toBe(1);
    expect(h.err()).toContain("Running from source");
  });
});
